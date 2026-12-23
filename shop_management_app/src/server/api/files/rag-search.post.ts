/**
 * RAG Search API endpoint - Proxy to Python RAG service.
 *
 * Performs semantic search using TF-IDF weighted embeddings.
 *
 * OPERATORS ONLY (restricted 2026-12-23).
 * This endpoint is an UNSCOPED proxy: it returns every file in the TF-IDF index,
 * with no regard for who is asking. It previously checked no role at all, so any
 * authenticated guest could enumerate filenames and preview URLs from galleries
 * they were never granted. Guests must use POST /api/galleries/search, which
 * resolves their accessible galleries and passes a file-id allow-list to the RAG
 * service. See plans/guest-artwork-search.md.
 *
 * Request body:
 *   - query: Search query (required)
 *   - top_k: Max results per page (default: 24)
 *   - previewSize: Preview dimension (default: 540)
 *   - min_similarity: Minimum similarity threshold (default: 0.25)
 *   - offset: Pagination offset (default: 0)
 */

import type { Viewer } from '~/server/utils/guestScope'
import { requireOperator } from '~/server/utils/requireRole'

export default defineEventHandler(async (event) => {
  // Guard FIRST, before the body is read or the RAG service is called.
  requireOperator(event.context.user as Viewer | null | undefined)

  const body = await readBody(event)
  const { query, top_k = 24, previewSize = 540, min_similarity = 0.25, offset = 0 } = body

  if (!query || !query.trim()) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Query is required'
    })
  }

  const ragServiceUrl = process.env.RAG_SERVICE_URL || 'http://localhost:8079'

  try {
    const ragResponse = await $fetch(`${ragServiceUrl}/api/v1/rag/search`, {
      method: 'POST',
      body: {
        query: query.trim(),
        top_k,
        preview_size: previewSize,
        min_similarity,
        offset
      }
    })

    return ragResponse
  } catch (error: any) {
    console.error('RAG search failed:', error)
    throw createError({
      statusCode: 502,
      statusMessage: `RAG service unavailable: ${error.message || 'Service not responding'}`
    })
  }
})
