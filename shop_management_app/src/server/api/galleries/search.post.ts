/**
 * Scoped semantic search for gallery artwork.
 *
 * WHY THIS EXISTS SEPARATELY FROM /api/files/rag-search
 * That endpoint is an unscoped proxy over the whole TF-IDF index. It is now
 * restricted to admin/user. Guests need the same natural-language pipeline over
 * only the galleries they have been granted, so the scoping lives HERE, in the
 * layer that has a session — the Python RAG service has none and can only honour
 * an allow-list it is handed.
 *
 * Request body:
 *   - query: Search query (required)
 *   - galleryId: Restrict to one gallery (optional; default = all accessible)
 *   - top_k: Max results per page (default 24, max 200)
 *   - previewSize: Preview dimension (default 540)
 *   - min_similarity: Minimum similarity threshold (default 0.25)
 *   - offset: Pagination offset (default 0)
 *
 * Access rule is NOT re-derived here: it comes from guestScope.getAccessibleGalleryIds(),
 * the same helper every /api/my-activity/* endpoint uses.
 */

import { db } from '~/lib/db'
import { galleries, galleryImages, galleryImageCaptions, captions } from '~/lib/gallery-schema'
import { getAccessibleGalleryIds, chunk, type Viewer } from '~/server/utils/guestScope'
import { buildPreviewUrl } from '~/server/utils/preview'
import { eq, and, inArray, asc } from 'drizzle-orm'

const MAX_TOP_K = 200
const PREVIEW_SIZE = 540

interface RawRagResult {
  file_id: number | string
  filename: string
  similarity: number
  preview_url: string
}

export default defineEventHandler(async (event) => {
  const user = event.context.user as Viewer | null
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const body = await readBody(event)
  const query = typeof body?.query === 'string' ? body.query.trim() : ''

  if (!query) {
    throw createError({ statusCode: 400, statusMessage: 'Query is required' })
  }

  const topK = Math.min(Math.max(Number(body?.top_k) || 24, 1), MAX_TOP_K)
  const previewSize = Math.min(Math.max(Number(body?.previewSize) || PREVIEW_SIZE, 64), 2048)
  const minSimilarity = Math.min(Math.max(Number(body?.min_similarity) ?? 0.25, 0), 1)
  const offset = Math.max(Number(body?.offset) || 0, 0)
  const requestedGalleryId = Number(body?.galleryId) || null

  // ── 1. Resolve which galleries this caller may search ────────────────────────
  // null means unrestricted (admin/user); an array means "exactly these", and an
  // EMPTY array means "no access at all" — which must not be confused with null.
  const accessibleGalleryIds = await getAccessibleGalleryIds(user)

  let scopeGalleryIds: number[]

  if (accessibleGalleryIds === null) {
    // Operators: every active gallery.
    const rows = await db
      .select({ id: galleries.id })
      .from(galleries)
      .where(eq(galleries.isActive, true))
    scopeGalleryIds = rows.map(r => r.id)
  } else {
    scopeGalleryIds = accessibleGalleryIds
  }

  // Optional single-gallery narrowing.
  if (requestedGalleryId !== null) {
    if (!scopeGalleryIds.includes(requestedGalleryId)) {
      // Asking for a gallery you cannot see is a 403, not an empty result:
      // returning [] would invite probing for gallery ids.
      throw createError({
        statusCode: 403,
        statusMessage: 'You do not have access to this gallery',
      })
    }
    scopeGalleryIds = [requestedGalleryId]
  }

  const emptyResponse = {
    results: [],
    query_time_ms: 0,
    has_more: false,
    total_matching: 0,
    min_similarity: minSimilarity,
    searchable_file_count: 0,
    gallery_count: scopeGalleryIds.length,
  }

  if (scopeGalleryIds.length === 0) {
    return emptyResponse
  }

  // ── 2. Expand to the file ids inside those galleries ─────────────────────────
  // DISTINCT: a file can sit in several of the caller's galleries.
  const allowedFileIds = new Set<string>()

  for (const galleryChunk of chunk(scopeGalleryIds, 500)) {
    const rows = await db
      .selectDistinct({ fileId: galleryImages.fileId })
      .from(galleryImages)
      .where(inArray(galleryImages.galleryId, galleryChunk))

    for (const row of rows) {
      if (row.fileId !== null && row.fileId !== undefined) {
        allowedFileIds.add(String(row.fileId))
      }
    }
  }

  // An empty allow-list means the caller can search nothing. Passing [] through to
  // the RAG service is correct and distinct from omitting it (which would mean
  // "unrestricted") — see the mask in py-code/rag_search/search.py.
  if (allowedFileIds.size === 0) {
    return emptyResponse
  }

  const fileIdArray = [...allowedFileIds]

  // ── 3. Ask the RAG service to search ONLY those files ────────────────────────
  const ragServiceUrl = process.env.RAG_SERVICE_URL || 'http://localhost:8079'

  let ragResult: { results?: RawRagResult[]; query_time_ms?: number; has_more?: boolean; total_matching?: number }

  try {
    ragResult = await $fetch(`${ragServiceUrl}/api/v1/rag/search`, {
      method: 'POST',
      body: {
        query,
        top_k: topK,
        preview_size: previewSize,
        min_similarity: minSimilarity,
        offset,
        file_ids: fileIdArray,
      },
    })
  } catch (error: any) {
    console.error('[galleries/search] RAG search failed:', error)
    throw createError({
      statusCode: 502,
      statusMessage: `RAG service unavailable: ${error?.message || 'Service not responding'}`,
    })
  }

  const rawResults = ragResult.results || []
  if (rawResults.length === 0) {
    return {
      ...emptyResponse,
      query_time_ms: ragResult.query_time_ms ?? 0,
      searchable_file_count: fileIdArray.length,
    }
  }

  // ── 4. Re-check the allow-list server-side ──────────────────────────────────
  // Defence in depth. The RAG service honours the mask, but a stale or buggy
  // response must not be able to disclose a file outside the caller's scope, so
  // the boundary is enforced here too rather than trusted downstream.
  const inScope = rawResults.filter(r => allowedFileIds.has(String(r.file_id)))

  // ── 5. Decorate with the galleries that contain each file ───────────────────
  const pageFileIds = inScope.map(r => Number(r.file_id)).filter(n => Number.isFinite(n))

  const galleryRows = pageFileIds.length > 0
    ? await db
        .select({
          fileId: galleryImages.fileId,
          galleryId: galleryImages.galleryId,
          galleryName: galleries.name,
        })
        .from(galleryImages)
        .innerJoin(galleries, eq(galleryImages.galleryId, galleries.id))
        .where(
          and(
            inArray(galleryImages.fileId, pageFileIds),
            // Only galleries the caller may actually see.
            inArray(galleryImages.galleryId, scopeGalleryIds)
          )
        )
        .orderBy(asc(galleries.name))
    : []

  const galleriesByFile = new Map<number, Array<{ id: number; name: string }>>()
  for (const row of galleryRows) {
    const key = Number(row.fileId)
    if (!galleriesByFile.has(key)) galleriesByFile.set(key, [])
    galleriesByFile.get(key)!.push({ id: row.galleryId, name: row.galleryName })
  }

  // ── 6. Main caption for each file (dual-scope aware) ─────────────────────────
  // Gallery-scoped captions win over file-level defaults, then is_main, then
  // caption id — the same precedence galleries/[id]/index.get.ts uses.
  const captionRows = pageFileIds.length > 0
    ? await db
        .select({
          fileId: galleryImageCaptions.fileId,
          linkGalleryImageId: galleryImageCaptions.galleryImageId,
          caption: captions.caption,
          isMain: galleryImageCaptions.isMain,
          captionId: captions.captionId,
        })
        .from(galleryImageCaptions)
        .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
        .where(inArray(galleryImageCaptions.fileId, pageFileIds))
    : []

  const captionByFile = new Map<number, string | null>()
  for (const fileId of pageFileIds) {
    const forFile = captionRows.filter(c => Number(c.fileId) === fileId)

    const preferred = forFile
      .slice()
      .sort((a, b) => {
        // Gallery-scoped first (a NULL gallery_image_id is a file-level default).
        const aIsFile = a.linkGalleryImageId === null
        const bIsFile = b.linkGalleryImageId === null
        if (aIsFile !== bIsFile) return aIsFile ? 1 : -1
        if (a.isMain !== b.isMain) return a.isMain ? -1 : 1
        return (a.captionId ?? 0) - (b.captionId ?? 0)
      })[0]

    captionByFile.set(fileId, preferred?.caption ?? null)
  }

  // ── 7. Shape the response ───────────────────────────────────────────────────
  const results = inScope.map(r => {
    const numericId = Number(r.file_id)
    return {
      fileId: numericId,
      fileName: r.filename || '',
      similarity: r.similarity,
      // Derived from the file id, per server/utils/preview.ts. The RAG service's
      // own preview_url is legacy-shaped and deliberately not forwarded.
      previewUrl: buildPreviewUrl(numericId, previewSize),
      galleries: galleriesByFile.get(numericId) || [],
      caption: captionByFile.get(numericId) ?? null,
    }
  })

  return {
    results,
    query_time_ms: ragResult.query_time_ms ?? 0,
    // Taken from the RAG service, which computes it AFTER masking — so it counts
    // only files in scope. Falling back to the naive heuristic would overstate it.
    has_more: ragResult.has_more ?? offset + results.length < (ragResult.total_matching ?? 0),
    total_matching: ragResult.total_matching ?? 0,
    min_similarity: minSimilarity,
    searchable_file_count: fileIdArray.length,
    gallery_count: scopeGalleryIds.length,
  }
})