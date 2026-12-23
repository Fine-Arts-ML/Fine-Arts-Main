/**
 * Composable for RAG (Retrieval-Augmented Generation) semantic search.
 *
 * Provides natural language search over files using TF-IDF weighted embeddings.
 * Supports infinite scroll pagination with similarity threshold filtering.
 *
 * TWO ENDPOINTS, ONE STATE MACHINE (2026-12-23)
 * Operators search every indexed file via /api/files/rag-search; guests search only
 * the galleries granted to them via /api/galleries/search. The two differ in scoping
 * and in response shape, so `endpoint` and `transform` are configurable.
 *
 * This is deliberately NOT a second composable for the guest page: the observer
 * re-arming, offset bookkeeping and threshold threading are the awkward parts, and
 * duplicating them is how two copies come to disagree.
 *
 * ⚠️ The returned object is a `reactive()` OBJECT, not a ref. Read `state.results`,
 * never `state.value.results` — doing the latter yields `undefined` forever.
 */

import { reactive } from 'vue'

export interface SearchResult {
  file_id: number | string
  filename: string
  similarity: number
  preview_url: string
  tags?: string
}

export interface RagSearchResponse {
  results: SearchResult[]
  query_time_ms: number
  has_more: boolean
  total_matching: number
  min_similarity: number
}

export interface UseRagSearchOptions {
  top_k?: number
  previewSize?: number
  min_similarity?: number
  /** Restrict to one gallery. Only meaningful on /api/galleries/search. */
  galleryId?: number | null
}

/**
 * Per-endpoint configuration. Both fields have defaults that reproduce the
 * operator behaviour exactly, so existing callers need no change.
 */
export interface UseRagSearchConfig {
  /** API route to POST to. Default: '/api/files/rag-search' (operators only). */
  endpoint?: string
  /**
   * Normalise one raw result into the shape the UI renders.
   * Default: rewrite the RAG service's legacy preview_url into a local proxy URL.
   */
  transform?: (raw: any, previewSize: number) => any
  /** Extra body fields merged into every request (e.g. a fixed galleryId). */
  extraBody?: Record<string, any>
}

export interface UseRagSearchState {
  results: SearchResult[]
  isLoading: boolean
  isLoadingMore: boolean
  error: string | null
  queryTimeMs: number
  hasMore: boolean
  totalMatching: number
  minSimilarity: number
}

interface SearchMethods {
  search: (query: string, options?: UseRagSearchOptions) => Promise<RagSearchResponse>
  loadMore: (options?: UseRagSearchOptions) => Promise<RagSearchResponse>
  clearResults: () => void
  retryLastSearch: () => Promise<RagSearchResponse>
}

/**
 * Build a preview proxy URL from a raw preview_url.
 * Extracts the fileId and uses the local preview proxy API.
 *
 * Module level (not inside the composable) so the default transform can reach it.
 */
export function buildPreviewProxyUrl(previewUrl: string, size: number): string {
  if (!previewUrl) return ''

  // Extract fileId from URLs like "/core/preview?fileId=8093&{prevsize}"
  const fileIdMatch = previewUrl.match(/fileId=(\d+)/)
  if (fileIdMatch) {
    return `/api/files/preview-proxy/${fileIdMatch[1]}?x=${size}&y=${size}`
  }

  // Fallback: return empty string if no fileId found
  return ''
}

/**
 * Default transform for the operator endpoint, which returns the RAG service's
 * legacy `preview_url` string. Preserves the exact previous behaviour.
 */
const defaultTransform = (result: any, previewSize: number) => ({
  ...result,
  preview_url: buildPreviewProxyUrl(result.preview_url, previewSize),
})

function createSearchState(): UseRagSearchState & SearchMethods {
  return reactive({
    results: [] as SearchResult[],
    isLoading: false,
    isLoadingMore: false,
    error: null as string | null,
    queryTimeMs: 0,
    hasMore: false,
    totalMatching: 0,
    minSimilarity: 0.30
  }) as UseRagSearchState & SearchMethods
}

export function useRagSearch(config: UseRagSearchConfig = {}) {
  const endpoint = config.endpoint || '/api/files/rag-search'
  const transform = config.transform || defaultTransform
  const extraBody = config.extraBody || {}

  const state = createSearchState()
  let lastQuery = ''
  let lastOptions: UseRagSearchOptions = {}

  /**
   * Perform semantic search (first page).
   *
   * @param query - Natural language search query
   * @param options - Search options (top_k, previewSize, min_similarity)
   */
  async function search(
    query: string,
    options: UseRagSearchOptions = {}
  ): Promise<RagSearchResponse> {
    lastQuery = query
    lastOptions = options

    const { top_k = 24, previewSize = 540, min_similarity = 0.25 } = options

    state.isLoading = true
    state.isLoadingMore = false
    state.error = null

    try {
      const response = await $fetch<any>(endpoint, {
        method: 'POST',
        body: {
          query,
          top_k,
          previewSize,
          min_similarity,
          offset: 0,
          // A caller-supplied gallery scope wins over a config-level default.
          ...(options.galleryId !== undefined && options.galleryId !== null
            ? { galleryId: options.galleryId }
            : extraBody),
          ...extraBody,
        }
      })

      const transformedResults = response.results.map((result: any) =>
        transform(result, options.previewSize || 540)
      )

      state.results = transformedResults
      state.queryTimeMs = response.query_time_ms
      state.hasMore = response.has_more ?? false
      state.totalMatching = response.total_matching ?? 0
      state.minSimilarity = response.min_similarity ?? min_similarity
      return {
        results: transformedResults,
        query_time_ms: response.query_time_ms,
        has_more: response.has_more ?? false,
        total_matching: response.total_matching ?? 0,
        min_similarity: response.min_similarity ?? min_similarity
      }
    } catch (err: any) {
      state.error = err.message || 'Search failed'
      state.results = []
      state.hasMore = false
      state.totalMatching = 0
      throw err
    } finally {
      state.isLoading = false
    }
  }

  /**
   * Load more results (pagination for infinite scroll).
   *
   * @param options - Search options (top_k, previewSize, min_similarity)
   * @returns Promise resolving to the RagSearchResponse with appended results
   */
  async function loadMore(
    options: UseRagSearchOptions = {}
  ): Promise<RagSearchResponse> {
    const { top_k = 24, previewSize = 540, min_similarity = 0.25 } = options

    if (!lastQuery) {
      throw new Error('No previous search to load more. Call search() first.')
    }

    state.isLoadingMore = true
    state.error = null

    try {
      const currentOffset = state.results.length
      const response = await $fetch<any>(endpoint, {
        method: 'POST',
        body: {
          query: lastQuery,
          top_k,
          previewSize,
          min_similarity: min_similarity || state.minSimilarity,
          offset: currentOffset,
          ...(options.galleryId !== undefined && options.galleryId !== null
            ? { galleryId: options.galleryId }
            : extraBody),
          ...extraBody,
        }
      })

      const transformedResults = response.results.map((result: any) =>
        transform(result, options.previewSize || 540)
      )

      // Append to existing results
      state.results = [...state.results, ...transformedResults]
      state.hasMore = response.has_more ?? false
      state.totalMatching = response.total_matching ?? state.totalMatching
      state.minSimilarity = response.min_similarity ?? state.minSimilarity

      return {
        results: transformedResults,
        query_time_ms: response.query_time_ms,
        has_more: response.has_more ?? false,
        total_matching: response.total_matching ?? state.totalMatching,
        min_similarity: response.min_similarity ?? state.minSimilarity
      }
    } catch (err: any) {
      state.error = err.message || 'Failed to load more results'
      throw err
    } finally {
      state.isLoadingMore = false
    }
  }

  /**
   * Clear search results.
   */
  function clearResults() {
    state.results = []
    state.isLoading = false
    state.isLoadingMore = false
    state.error = null
    state.queryTimeMs = 0
    state.hasMore = false
    state.totalMatching = 0
    state.minSimilarity = 0.30
    lastQuery = ''
    lastOptions = {}
  }

  /**
   * Retry the last search.
   */
  async function retryLastSearch() {
    if (!lastQuery) {
      throw new Error('No previous search to retry')
    }
    return search(lastQuery, lastOptions)
  }

  // Attach methods to the state object so they're available on the same reactive reference.
  state.search = search
  state.loadMore = loadMore
  state.clearResults = clearResults
  state.retryLastSearch = retryLastSearch

  // Return the reactive state object directly so Vue tracks changes to all properties.
  // Destructuring (e.g. totalMatching: state.totalMatching) copies primitive values and breaks reactivity.
  return state
}
