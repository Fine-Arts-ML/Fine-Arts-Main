/**
 * Hash coverage report for reverse image search.
 *
 * WHY THIS EXISTS
 * ---------------
 * Reverse image search can only match files that already have a usable row in
 * `bre_hashes`. Nothing kept that table in step with the folder scope, so 57
 * in-scope pictures were silently unsearchable and nobody could see it.
 *
 * This endpoint answers "how many in-scope pictures are NOT searchable?" with a
 * single cheap query — no image I/O, no downloads — so it is safe to call on page
 * load and drive a badge.
 *
 * It deliberately distinguishes THREE states, because conflating them is what
 * hid the original problem:
 *
 *   hashed  — a row exists with all three hashes populated
 *   failed  — a row exists but a hash column is NULL, or hash_failed is set.
 *             The old script wrote NULLs and inserted anyway, which made a
 *             broken file LOOK hashed.
 *   missing — no row at all. Never attempted.
 *
 * Plan: plans/hash-backfill-and-sync.md
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'

export default defineEventHandler(async (event) => {
  try {
    // Fail closed, exactly like the file browser: no configured folders means no
    // defined corpus, so report zeroes rather than scanning the whole instance.
    const scopeClause = await buildFileBrowserScopeClause()
    if (!scopeClause) {
      return {
        configured: false,
        message: 'No folders configured in App Settings → Browse',
        inScope: 0,
        hashed: 0,
        failed: 0,
        missing: 0,
        coveragePercent: 0,
      }
    }

    // One pass over the scoped set. The hash-side LEFT JOIN is matched on
    // `fc.fileid::text = h.id` — the cast is on the filecache side because
    // bre_hashes.id is text while oc_filecache.fileid is bigint.
    const result = await db.execute(sql`
      SELECT
        COUNT(*)::int AS "inScope",
        COUNT(*) FILTER (
          WHERE h.id IS NOT NULL
            AND h.w_hash IS NOT NULL
            AND h.a_hash IS NOT NULL
            AND h.p_hash IS NOT NULL
            AND COALESCE(h.hash_failed, FALSE) = FALSE
        )::int AS "hashed",
        COUNT(*) FILTER (
          WHERE h.id IS NOT NULL
            AND (
              h.w_hash IS NULL
              OR h.a_hash IS NULL
              OR h.p_hash IS NULL
              OR COALESCE(h.hash_failed, FALSE) = TRUE
            )
        )::int AS "failed"
      FROM oc_filecache fc
      LEFT JOIN bre_hashes h ON h.id = fc.fileid::text
      WHERE ${scopeClause}
    `)

    const row = (result as any).rows?.[0] || {}
    const inScope = Number(row.inScope ?? 0)
    const hashed = Number(row.hashed ?? 0)
    const failed = Number(row.failed ?? 0)
    const missing = Math.max(inScope - hashed - failed, 0)

    return {
      configured: true,
      inScope,
      hashed,
      failed,
      missing,
      // Rounded to one decimal so a badge can show 96.4% rather than 96.3733.
      coveragePercent: inScope > 0 ? Math.round((hashed / inScope) * 1000) / 10 : 0,
      // True when something needs attention. The UI badge keys off this.
      needsAttention: missing > 0 || failed > 0,
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[hash-coverage] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to compute hash coverage',
      data: error.message,
    })
  }
})