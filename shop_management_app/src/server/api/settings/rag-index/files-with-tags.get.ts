/**
 * Files With Tags API
 *
 * File-centric counterpart to the tag-centric List View. The List View answers
 * "which files carry tag X?"; this answers "what tags does file Y carry?" — the
 * view needed to edit a file's tags without hunting through 884 tag rows.
 *
 * Returns one row per image file with its tags aggregated into an array, plus
 * description/caption presence flags so the row shows at a glance what is missing.
 *
 * Uses the drizzle singleton rather than a per-request `new Pool()`.
 */

import { sql, inArray } from 'drizzle-orm'
import { db } from '~/lib/db'
import { captions as captionsPool, galleryImageCaptions } from '~/lib/gallery-schema'
import { ocFilecache, ocSystemtag, ocSystemtagObjectMapping, breDescriptions } from '~/lib/nextcloud-schema'
// Shared with captions-list and descriptions-list so all three tabs scope to the
// same folders. This endpoint originally owned a private copy of the resolver; the
// other two did not have it, which is why they leaked appdata avatars.
import { loadConfiguredFolderPrefixes } from '~/server/utils/indexFolderScope'

export default defineEventHandler(async (event) => {
  const user = (event as any).context?.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const query = getQuery(event)
  const search = ((query.search as string) || '').trim()
  const filter = (query.filter as string) || 'all'   // all | tagged | untagged
  const limit = Math.min(parseInt(query.limit as string) || 50, 200)
  const offset = parseInt(query.offset as string) || 0

  // ---------------------------------------------------------------------------
  // SCOPE: honour the admin-configured folders (App Settings -> Browse)
  //
  // Those folders are stored in bre_index_config under 'selected_index_path' as
  // { folders: [{ path: '/Tom/Bre/Artwork', storageId: 1 }, ...] } using FRONTEND
  // paths. oc_filecache.path uses the INTERNAL convention instead:
  //     /Tom/Bre/Artwork  ->  files/Bre/Artwork
  // i.e. the leading /{userId} segment becomes 'files' (see convertToFrontendPath
  // in server/utils/directoryScanner.ts, which documents this mapping).
  //
  // Two further corrections are required, both verified against this database:
  //   1. Version history must be excluded. oc_filecache also stores 'files_versions/...'
  //      rows (541 of them) which are duplicate snapshots of real files and would
  //      otherwise appear as phantom "files" with their own ids.
  //   2. PICTURES ONLY — excludes folders, documents, spreadsheets, dotfiles.
  //
  // ---------------------------------------------------------------------------
  const isImage = sql`${ocFilecache.name} NOT LIKE '.%'
    AND ${ocFilecache.mimetype} IN (SELECT id FROM oc_mimetypes WHERE mimetype LIKE 'image/%')
    AND ${ocFilecache.path} NOT LIKE 'files_versions/%'`

  /**
   * Build the internal-path prefix list from the configured folders.
   * Returns an empty array when no folders are configured, in which case NO
   * path restriction is applied (fail-open) rather than returning zero rows.
   */
  const configuredPrefixes = await loadConfiguredFolderPrefixes()
  const hasFolderScope = configuredPrefixes.length > 0

  // EXISTS subquery keeps the row count at one-per-file and avoids fan-out.
  // Caption/description coverage is still reported per row below (see caption_count
  // and has_description), it just is no longer filterable here — that belongs to the
  // Captions and Descriptions tabs.
  const hasTag = sql`EXISTS (
    SELECT 1 FROM oc_systemtag_object_mapping m WHERE m.objectid::text = ${ocFilecache.fileid}::text
  )`

  const conditions = [isImage]

  if (hasFolderScope) {
    // Restrict to the configured folders (recursive). sql.join OR-s them and also
    // handles the single-folder case, so no branching is needed.
    const orParts = configuredPrefixes.map(prefix =>
      sql`${ocFilecache.path} LIKE ${prefix + '/%'}`
    )
    conditions.push(sql`(${sql.join(orParts, sql` OR `)})`)
  }

  if (search) {
    conditions.push(sql`${ocFilecache.name} ILIKE ${'%' + search + '%'}`)
  }

  // Tags-only filters. The caption/description branches were removed because this
  // endpoint backs the TAGS tab, and filtering it by caption/description coverage
  // duplicated the Descriptions and Captions tabs. The per-row badges below still
  // SHOW caption/description coverage, which is the useful part here.
  switch (filter) {
    case 'tagged':   conditions.push(hasTag); break
    case 'untagged': conditions.push(sql`NOT ${hasTag}`); break
    // 'all' and anything unrecognised fall through with no extra predicate.
  }

  const whereClause = conditions.length > 0
    ? sql.join(conditions, sql` AND `)
    : sql.raw('TRUE')

  try {
    // 1. Total matching files (for pagination)
    //
    // NOTE: `oc_filecache` must NOT be aliased here. The ${whereClause} fragment is
    // built from drizzle column objects (${ocFilecache.name} etc.), which always emit
    // the FULLY QUALIFIED name "oc_filecache"."name". Aliasing the table as `fc`
    // therefore makes Postgres reject the query with:
    //     invalid reference to FROM-clause entry for table "oc_filecache"
    // Verified against the live database via scripts/probe-files-with-tags.mjs.
    const countResult = await db.execute(sql`
      SELECT COUNT(*)::int AS count FROM oc_filecache WHERE ${whereClause}
    `)
    const total = parseInt((countResult as any).rows?.[0]?.count ?? '0')

    // 2. The page of files (same unaliased-FROM rule as above)
    const pageResult = await db.execute(sql`
      SELECT
        fileid::text AS file_id,
        name AS file_name,
        path AS file_path
      FROM oc_filecache
      WHERE ${whereClause}
      ORDER BY name
      LIMIT ${limit} OFFSET ${offset}
    `)

    const rows: any[] = (pageResult as any).rows || []
    const fileIds = rows.map(r => r.file_id)

    if (fileIds.length === 0) {
      return { files: [], total, limit, offset }
    }

    // 3. Tags for every file on this page — one grouped query, no N+1.
    const tagRows = await db
      .select({
        fileId: ocSystemtagObjectMapping.objectid,
        tagId: ocSystemtag.id,
        tagName: ocSystemtag.name,
      })
      .from(ocSystemtagObjectMapping)
      .innerJoin(ocSystemtag, sql`${ocSystemtagObjectMapping.systemtagid} = ${ocSystemtag.id}`)
      .where(inArray(ocSystemtagObjectMapping.objectid, fileIds))

    const tagsByFile = new Map<string, Array<{ id: number; name: string }>>()
    for (const t of tagRows) {
      const key = String((t as any).fileId)
      if (!tagsByFile.has(key)) tagsByFile.set(key, [])
      tagsByFile.get(key)!.push({ id: Number((t as any).tagId), name: (t as any).tagName })
    }

    // 4. Caption presence + provenance for the page (bulk).
    const captionRows = await db
      .select({
        fileId: galleryImageCaptions.fileId,
        provenance: captionsPool.provenance,
      })
      .from(galleryImageCaptions)
      .innerJoin(captionsPool, sql`${galleryImageCaptions.captionId} = ${captionsPool.captionId}`)
      .where(inArray(galleryImageCaptions.fileId, fileIds.map(Number)))

    const captionMeta = new Map<string, { count: number; ai: number; manual: number }>()
    for (const c of captionRows) {
      const key = String((c as any).fileId)
      const entry = captionMeta.get(key) || { count: 0, ai: 0, manual: 0 }
      entry.count += 1
      if ((c as any).provenance === 'ai') entry.ai += 1
      else entry.manual += 1
      captionMeta.set(key, entry)
    }

    // 5. Description presence for the page (bulk).
    const descRows = await db
      .select({ fileId: breDescriptions.fileId })
      .from(breDescriptions)
      .where(inArray(breDescriptions.fileId, fileIds))
    const descFileSet = new Set(descRows.map(d => String((d as any).fileId)))

    const files = rows.map(row => {
      const id = row.file_id
      const cap = captionMeta.get(id)
      return {
        file_id: id,
        file_name: row.file_name || 'Unknown',
        file_path: row.file_path || '',
        preview_url: `/api/files/preview-proxy/${id}?x=200&y=200`,
        tags: (tagsByFile.get(id) || []).sort((a, b) => a.name.localeCompare(b.name)),
        has_description: descFileSet.has(id),
        caption_count: cap?.count ?? 0,
        caption_ai_count: cap?.ai ?? 0,
        caption_manual_count: cap?.manual ?? 0,
      }
    })

    return { files, total, limit, offset }
  } catch (error: any) {
    console.error('[files-with-tags] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to fetch files with tags: ${error.message}`,
    })
  }
})