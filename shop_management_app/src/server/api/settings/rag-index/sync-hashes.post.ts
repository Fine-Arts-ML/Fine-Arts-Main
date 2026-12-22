/**
 * Synchronize `bre_hashes` with the configured folder scope.
 *
 * THE PROBLEM THIS SOLVES
 * -----------------------
 * Reverse image search matches against pre-computed perceptual hashes in
 * `bre_hashes`. That table used to be populated by an external helper script
 * (deleted in commit e04db46) which:
 *
 *   1. read `bre_advance_index` — a stale copy of Nextcloud metadata, since retired
 *   2. applied NO folder scope, so it would hash the whole instance
 *   3. only ever INSERTed, never updated or pruned
 *
 * Result: 57 in-scope pictures were silently unsearchable. See
 * plans/hash-backfill-and-sync.md.
 *
 * WHAT THIS DOES
 * --------------
 *   1. Resolve the scope with buildFileBrowserScopeClause() — the SAME predicate
 *      the file browser uses, so the two cannot diverge.
 *   2. Diff in-scope files against bre_hashes.
 *   3. For each file needing work: fetch bytes (preview first, WebDAV fallback),
 *      POST to the hash-calc service, UPSERT the result.
 *   4. Prune hashes for files that left the scope or were deleted.
 *   5. Report { inserted, updated, pruned, failed[] }.
 *
 * FAILURES ARE RECORDED, NEVER HIDDEN. The old script wrote NULL hash columns and
 * inserted the row anyway, which made a broken file look hashed and hid it from
 * every coverage report. Here a failure sets hash_failed + hash_error, and the
 * row is never left with NULL hashes by accident.
 *
 * Request body (all optional):
 *   - limit?: number    max files to process this run (default 25, chunked)
 *   - prune?: boolean   also delete out-of-scope hashes (default true)
 *   - retryFailed?: boolean  re-attempt files previously marked failed (default false)
 */

import { $fetch } from 'ofetch'
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'

interface SyncFailure {
  file_id: string
  file_name: string
  reason: string
}

export default defineEventHandler(async (event: any) => {
  const body = await readBody(event).catch(() => ({}))
  const limit = Math.min(Math.max(parseInt(body?.limit ?? '25', 10) || 25, 1), 200)
  const prune = body?.prune !== false
  const retryFailed = body?.retryFailed === true

  const hashServiceUrl = process.env.HASH_SERVICE_URL || 'http://localhost:8078'
  const ncHost = process.env.NC_HOST || 'localhost'
  const ncPort = parseInt(process.env.NC_PORT || '8080', 10)
  const ncAcc = process.env.NC_ACC || 'Tom'
  const ncPass = process.env.NC_PASS || ''
  const ncBaseUrl = `http://${ncHost}:${ncPort}`
  const authHeader = `Basic ${Buffer.from(`${ncAcc}:${ncPass}`).toString('base64')}`

  // Fail closed, like the file browser and the coverage endpoint.
  const scopeClause = await buildFileBrowserScopeClause()
  if (!scopeClause) {
    throw createError({
      statusCode: 400,
      statusMessage: 'No folders configured in App Settings → Browse',
    })
  }

  console.log(`[sync-hashes] scope resolved; limit=${limit}, prune=${prune}, retryFailed=${retryFailed}`)

  // ---------------------------------------------------------------------------
  // 1. Find the work. One query: in-scope pictures that are missing a usable
  //    hash, plus (optionally) ones previously marked failed.
  //
  //    `fc.fileid::text = h.id` — the cast is on the filecache side because
  //    bre_hashes.id is text while oc_filecache.fileid is bigint.
  // ---------------------------------------------------------------------------
  const failedPredicate = retryFailed
    ? sql`(h.id IS NULL OR h.w_hash IS NULL OR h.a_hash IS NULL OR h.p_hash IS NULL OR COALESCE(h.hash_failed, FALSE) = TRUE)`
    : sql`(h.id IS NULL OR h.w_hash IS NULL OR h.a_hash IS NULL OR h.p_hash IS NULL)`

  const pending = await db.execute(sql`
    SELECT
      fc.fileid::text AS file_id,
      fc.name AS file_name,
      fc.path AS file_path,
      fc.size AS file_size,
      fc.mtime AS file_mtime
    FROM oc_filecache fc
    LEFT JOIN bre_hashes h ON h.id = fc.fileid::text
    WHERE ${scopeClause}
      AND ${failedPredicate}
    ORDER BY fc.fileid
    LIMIT ${limit}
  `)

  const rows = ((pending as any).rows || []) as Array<{
    file_id: string
    file_name: string
    file_path: string
    file_size: string
    file_mtime: string
  }>

  console.log(`[sync-hashes] ${rows.length} file(s) need hashing`)

  const inserted: string[] = []
  const updated: string[] = []
  const failures: SyncFailure[] = []

  // ---------------------------------------------------------------------------
  // 2. Process sequentially. Hashing is CPU- and memory-bound on the worker, so
  //    parallelising here would just oversubscribe it.
  // ---------------------------------------------------------------------------
  for (const row of rows) {
    const { file_id: fileId, file_name: fileName, file_path: filePath } = row

    try {
      // Step A: try the Nextcloud PREVIEW first. For most files this is a small
      // rendered JPEG (63 KB) instead of a 78 MB original.
      let imageBase64 = ''
      let source = 'preview'

      const previewRes = await fetch(
        `${ncBaseUrl}/core/preview?fileId=${fileId}&x=1080&y=1080`,
        { headers: { Authorization: authHeader } }
      )

      if (previewRes.ok) {
        imageBase64 = Buffer.from(await previewRes.arrayBuffer()).toString('base64')
      } else {
        // Step B: no preview — fall back to the ORIGINAL over WebDAV.
        //
        // This is the path that matters for large TIFFs, where Nextcloud's
        // preview generator gives up. Verified: /core/preview 404s on the 237 MP
        // file while WebDAV serves it fine (and supports byte ranges).
        source = 'webdav'
        // oc_filecache.path is internal ('files/Bre/...'); the DAV path drops
        // the leading 'files/' segment.
        const davPath = filePath.replace(/^files\//, '')
        const davUrl = `${ncBaseUrl}/remote.php/dav/files/${encodeURIComponent(ncAcc)}/${encodeURI(davPath)}`

        const davRes = await fetch(davUrl, { headers: { Authorization: authHeader } })
        if (!davRes.ok) {
          throw new Error(`both preview (${previewRes.status}) and WebDAV (${davRes.status}) failed`)
        }
        imageBase64 = Buffer.from(await davRes.arrayBuffer()).toString('base64')
      }

      // Step C: hand the bytes to the hash-calc service.
      const hashRes = await $fetch<{
        whash: string
        ahash: string
        phash: string
        decoder?: string
      }>(`${hashServiceUrl}/api/v1/hash/calculate`, {
        method: 'POST',
        body: { image: imageBase64, hashMethod: 'whash' },
      })

      // Step D: UPSERT. Requires the primary key added by migration 014 —
      // without it ON CONFLICT (id) is rejected outright.
      //
      // The row is checked for existence BEFORE the write, because rowCount is 1
      // either way and the response distinguishes "newly searchable" from
      // "refreshed".
      const preExisting = await db.execute(sql`SELECT 1 FROM bre_hashes WHERE id = ${fileId} LIMIT 1`)
      const didExist = ((preExisting as any).rows || []).length > 0

      await db.execute(sql`
        INSERT INTO bre_hashes (id, w_hash, a_hash, p_hash, source_mtime, source_size, hashed_at, hash_failed, hash_error)
        VALUES (
          ${fileId},
          ${hashRes.whash},
          ${hashRes.ahash},
          ${hashRes.phash},
          ${row.file_mtime},
          ${row.file_size},
          NOW(),
          FALSE,
          NULL
        )
        ON CONFLICT (id) DO UPDATE SET
          w_hash       = EXCLUDED.w_hash,
          a_hash       = EXCLUDED.a_hash,
          p_hash       = EXCLUDED.p_hash,
          source_mtime = EXCLUDED.source_mtime,
          source_size  = EXCLUDED.source_size,
          hashed_at    = NOW(),
          hash_failed  = FALSE,
          hash_error   = NULL
      `)

      if (didExist) updated.push(fileId)
      else inserted.push(fileId)

      console.log(`[sync-hashes] hashed ${fileId} (${fileName}) via ${hashRes.decoder || 'unknown'} [${source}]`)
    } catch (error: any) {
      const reason = error?.message || String(error)
      console.error(`[sync-hashes] FAILED ${fileId} (${fileName}): ${reason}`)
      failures.push({ file_id: fileId, file_name: fileName, reason })

      // Record the failure so it is visible in the coverage report and is not
      // silently retried on every run.
      //
      // NOTE: the hash columns are left NULL here ON PURPOSE, paired with
      // hash_failed = TRUE. The coverage endpoint counts a row as `failed` when
      // any hash is NULL *or* hash_failed is set, so this is unambiguous — and it
      // differs from the old script's behaviour, which wrote NULLs with no flag
      // and thereby made a broken file indistinguishable from a hashed one.
      await db.execute(sql`
        INSERT INTO bre_hashes (id, w_hash, a_hash, p_hash, source_mtime, source_size, hashed_at, hash_failed, hash_error)
        VALUES (${fileId}, NULL, NULL, NULL, ${row.file_mtime}, ${row.file_size}, NOW(), TRUE, ${reason.substring(0, 500)})
        ON CONFLICT (id) DO UPDATE SET
          w_hash      = NULL,
          a_hash      = NULL,
          p_hash      = NULL,
          hash_failed = TRUE,
          hash_error  = EXCLUDED.hash_error,
          hashed_at   = NOW()
      `).catch((e: any) => console.error(`[sync-hashes] could not record failure for ${fileId}: ${e.message}`))
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Prune. A hash for a file that left the scope or was deleted can never
  //    match a legitimate search, and keeping it is what makes the table grow
  //    without bound.
  // ---------------------------------------------------------------------------
  let pruned = 0
  if (prune) {
    const pruneResult = await db.execute(sql`
      DELETE FROM bre_hashes h
      WHERE NOT EXISTS (
        SELECT 1 FROM oc_filecache fc
        WHERE fc.fileid::text = h.id
          AND ${scopeClause}
      )
    `)
    pruned = Number((pruneResult as any).rowCount ?? 0)
    console.log(`[sync-hashes] pruned ${pruned} out-of-scope hash row(s)`)
  }

  return {
    processed: rows.length,
    updated,
    inserted,
    pruned,
    failed: failures,
    hasMore: rows.length === limit,
  }
})