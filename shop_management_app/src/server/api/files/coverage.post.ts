/**
 * Bulk File Coverage API
 *
 * The tags / caption / description booleans for an arbitrary set of file ids,
 * in one request.
 *
 * WHY THIS EXISTS BESIDE /api/files/tree
 * --------------------------------------
 * The two surfaces reach coverage by different routes, because they hold
 * different amounts of data:
 *
 *   tree   fully loaded (one scoped query) → coverage rides along in that query
 *   cards  PAGINATED → cannot use the tree query, so they ask for a page's ids
 *
 * Duplicating the three lookups inline in every paginated endpoint is how the
 * tag-manager tabs came to disagree about scope in the first place
 * (APP-DOCUMENTATION-AND-FINDINGS §8.6), so the definition lives here once.
 *
 * ⚠️ The three file-id columns are NOT the same type and the casts are load
 *    bearing — see the note in files/tree.get.ts. In short:
 *      oc_filecache.fileid                  bigint
 *      bre_gallery_image_captions.file_id   bigint   → compare directly
 *      bre_descriptions.file_id             varchar  → needs ::text
 *      oc_systemtag_object_mapping.objectid varchar  → needs ::text
 *
 * Read-only. Nothing here writes.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { requireOperator } from '~/server/utils/requireRole'
import type { Viewer } from '~/server/utils/guestScope'

/** Guard rail: a page is ~48 cards, so anything past a few thousand is a bug. */
const MAX_IDS = 5000

export default defineEventHandler(async (event) => {
  requireOperator(event.context.user as Viewer | null | undefined)

  const body = await readBody(event)
  const rawIds: unknown = body?.fileIds

  if (!Array.isArray(rawIds)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'fileIds must be an array',
    })
  }

  // Numbers only, de-duplicated. Anything else is rejected rather than coerced:
  // a NaN slipping into an IN list would silently return nothing.
  const fileIds = Array.from(
    new Set(
      rawIds
        .map((v: unknown) => Number(v))
        .filter((n: number) => Number.isInteger(n) && n > 0)
    )
  )

  if (fileIds.length === 0) {
    return { coverage: {} as Record<string, { hasTags: boolean; hasCaption: boolean; hasDescription: boolean }> }
  }

  if (fileIds.length > MAX_IDS) {
    throw createError({
      statusCode: 400,
      statusMessage: `Too many fileIds (max ${MAX_IDS})`,
    })
  }

  try {
    // One grouped query per pipeline — no N+1. Each returns only the ids that
    // HAVE the feature, so a sparse table (9 captions today) stays cheap.
    const [tagRows, captionRows, descRows] = await Promise.all([
      db.execute(sql`
        SELECT DISTINCT objectid::text AS file_id
        FROM oc_systemtag_object_mapping
        WHERE objecttype = 'files'
          AND objectid IN (${sql.join(fileIds.map(id => sql`${id}::text`), sql`, `)})
      `),
      db.execute(sql`
        SELECT DISTINCT file_id::text AS file_id
        FROM bre_gallery_image_captions
        WHERE file_id IS NOT NULL
          AND file_id IN (${sql.join(fileIds.map(id => sql`${id}`), sql`, `)})
      `),
      db.execute(sql`
        SELECT DISTINCT file_id
        FROM bre_descriptions
        WHERE file_id IN (${sql.join(fileIds.map(id => sql`${id}::text`), sql`, `)})
      `),
    ])

    const withTags = new Set<string>(((tagRows as any).rows || []).map((r: any) => String(r.file_id)))
    const withCaption = new Set<string>(((captionRows as any).rows || []).map((r: any) => String(r.file_id)))
    const withDesc = new Set<string>(((descRows as any).rows || []).map((r: any) => String(r.file_id)))

    // Every requested id is present in the response, even with all three false,
    // so the client can distinguish "known, nothing attached" from "not looked
    // up yet" — the latter must keep rendering a placeholder.
    const coverage: Record<string, { hasTags: boolean; hasCaption: boolean; hasDescription: boolean }> = {}
    for (const id of fileIds) {
      const key = String(id)
      coverage[key] = {
        hasTags: withTags.has(key),
        hasCaption: withCaption.has(key),
        hasDescription: withDesc.has(key),
      }
    }

    return { coverage }
  } catch (error: any) {
    console.error('[coverage] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch file coverage',
      data: error.message,
    })
  }
})