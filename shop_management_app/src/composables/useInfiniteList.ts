/**
 * Infinite-scroll pagination for offset-based list endpoints.
 *
 * Most lists in this app (files.vue, linked-files.vue) append results as the
 * user scrolls rather than slicing them into numbered pages. This composable
 * provides that behaviour for any endpoint that accepts `limit` + `offset` and
 * returns `{ items, total }`.
 *
 * It follows the same IntersectionObserver + sentinel approach already used by
 * tags.vue and files.vue, with two refinements:
 *
 *   1. `append: true` grows the existing array instead of replacing it, which is
 *      what makes scroll feel continuous rather than page-like.
 *   2. The observer is re-armed after every load. Without this the sentinel stays
 *      "intersecting" from the previous batch and either double-fires or never
 *      fires again.
 *
 * @example
 * const list = useInfiniteList({
 *   pageSize: 50,
 *   fetchPage: async ({ limit, offset }) => {
 *     const res = await $fetch('/api/example', { query: { limit, offset } })
 *     return { items: res.items, total: res.total }
 *   },
 * })
 *
 * list.reset()          // back to the first page (search, filter, sort change)
 * list.loadMore()       // fetch and append the next page
 */

import { ref, computed, shallowRef, nextTick, onUnmounted, unref } from 'vue'
import type { Ref } from 'vue'

export interface InfiniteListOptions<T> {
  /** Rows requested per page. */
  pageSize?: number
  /** Fetch one page. Must resolve to the items plus the server's total count. */
  fetchPage: (ctx: { limit: number; offset: number }) => Promise<{ items: T[]; total: number }>
  /** Called after each successful load; receives the full accumulated array. */
  onItems?: (items: T[]) => void
  /**
   * Optional sentinel ref owned by the caller. Use this when the page template
   * binds `ref="mySentinelRef"` — passing it in lets the observer attach to the
   * real element without the caller copying refs by hand.
   */
  sentinelRef?: Ref<HTMLElement | null>
}

export function useInfiniteList<T>(options: InfiniteListOptions<T>) {
  const pageSize = options.pageSize ?? 50

  const items = shallowRef<T[]>([])
  const total = ref(0)
  const loading = ref(false)          // first page / reset load
  const loadingMore = ref(false)      // subsequent pages
  const offset = ref(0)
  const sentinelRef = ref<HTMLElement | null>(null)

  let observer: IntersectionObserver | null = null
  // Guards against a second call racing the first while a request is in flight.
  // Without it the sentinel can fire twice and append the same page twice.
  let inFlight = false

  const hasMore = computed(() => items.value.length < total.value)
  const isLoading = computed(() => loading.value || loadingMore.value)

  /** True while a request is running; used by the sentinel markup. */
  function teardown() {
    if (observer) {
      observer.disconnect()
      observer = null
    }
  }

  /**
   * Observe the sentinel and append the next page when it scrolls into view.
   * `rootMargin` starts the fetch 200px early so the next batch is usually
   * already present by the time the user reaches the bottom.
   */
  function observe() {
    teardown()
    // Prefer a caller-supplied sentinel (bound by the template) over the internal one.
    const el = unref(options.sentinelRef) || sentinelRef.value
    if (!el) return

    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && hasMore.value && !inFlight) {
          loadMore()
        }
      },
      { root: null, rootMargin: '200px', threshold: 0 },
    )
    observer.observe(el)
  }

  /**
   * Load one page.
   * @param append When false (default) the list is replaced — a reset/search.
   *               When true the page is appended — an infinite-scroll step.
   */
  async function load(append = false) {
    if (inFlight) return
    inFlight = true

    if (append) loadingMore.value = true
    else loading.value = true

    // A reset must zero the offset even if a previous append was mid-flight.
    if (!append) offset.value = 0

    try {
      const { items: pageItems, total: pageTotal } = await options.fetchPage({
        limit: pageSize,
        offset: offset.value,
      })

      total.value = pageTotal || 0

      if (append) {
        // Append, skipping any ids already present so a shifted OFFSET caused by
        // concurrent writes cannot duplicate a row.
        const existing = new Set(items.value.map((i: any) => i?.file_id ?? i?.id ?? JSON.stringify(i)))
        const fresh = pageItems.filter((i: any) => !existing.has(i?.file_id ?? i?.id ?? JSON.stringify(i)))
        const next = [...items.value, ...fresh]
        items.value = next
        options.onItems?.(next)
      } else {
        items.value = pageItems
        options.onItems?.(pageItems)
      }

      // Advance only after a successful load, so a failed page does not create
      // an unrecoverable gap in the sequence.
      offset.value += pageItems.length

      // Re-arm: the sentinel is still in view after appending, and the observer
      // only fires on transitions, so it must be re-created to trigger again.
      await nextTick()
      observe()
    } catch (error) {
      console.error('[useInfiniteList] load failed:', error)
    } finally {
      loading.value = false
      loadingMore.value = false
      inFlight = false
    }
  }

  /** Reset to the first page. Use when search/filter/sort changes. */
  function reset() {
    offset.value = 0
    items.value = []
    total.value = 0
    return load(false)
  }

  /** Append the next page. */
  function loadMore() {
    return load(true)
  }

  /**
   * Replace a single item immutably.
   *
   * `items` is a shallowRef (deliberate: deep-proxying thousands of accumulated rows
   * would be wasteful), so mutating a property INSIDE an item does not notify Vue and
   * the UI silently fails to update. Any in-place edit must go through this instead.
   *
   * @example
   * updateItem('42', row => ({ ...row, pinned: true }))
   */
  function updateItem(key: any, updater: (item: T) => T) {
    const matches = (item: T) => (item as any)?.file_id === key || (item as any)?.id === key
    items.value = items.value.map(item => (matches(item) ? updater(item) : item))
  }

  /**
   * Remove items whose key matches, immutably.
   *
   * Needed alongside updateItem for the same shallowRef reason: filtering the array
   * in place would not notify Vue.
   */
  function removeItem(key: any) {
    const matches = (item: T) => (item as any)?.file_id === key || (item as any)?.id === key
    items.value = items.value.filter(item => !matches(item))
  }

  onUnmounted(teardown)

  return {
    items,
    total,
    loading,
    loadingMore,
    isLoading,
    hasMore,
    offset,
    sentinelRef,
    load,
    reset,
    loadMore,
    observe,
    teardown,
    updateItem,
    removeItem,
  }
}