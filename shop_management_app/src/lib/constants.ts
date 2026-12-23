export const HASH_TYPES = {
  WHASH: 'whash',
  AHASH: 'ahash',
  PHASH: 'phash',
} as const

export type HashType = typeof HASH_TYPES[keyof typeof HASH_TYPES]

export const IMAGE_RESIZE_CONFIG = {
  SMALL: { width: 220, height: 220 },
  MEDIUM: { width: 540, height: 540 },
  LARGE: { width: 1080, height: 1080 },
} as const

export const DEFAULT_BATCH_SIZE = 20
export const MAX_BATCH_SIZE = 100

export const TABS = {
  SHOPS: 'shops',
  ACCOUNTS: 'accounts',
  PERFORMANCE: 'performance',
  OVERVIEW: 'overview',
  ADD_FILES: 'add-files',
} as const

// Utility function to merge class names
export function cn(...classes: (string | undefined | null | false)[]) {
  return classes.filter(Boolean).join(' ')
}

// --- Guest artwork search ---
//
// Guests only get a natural-language search surface when it is worth having:
// scrolling a handful of images is easier than typing a query. The thresholds live
// here rather than inline so the SIDEBAR LINK and the PAGE read the same rule —
// otherwise the link can appear for a guest whose direct navigation is refused.
export const GUEST_SEARCH = {
  /** Offer search when the guest has access to more than this many galleries. */
  MIN_GALLERIES: 1,
  /** …or more than this many images combined. */
  MIN_FILES: 25,
} as const

/**
 * Whether the guest artwork search should be offered.
 *
 * @param galleries - The guest's accessible galleries, each with an imageCount
 * @returns true when the gallery count OR the combined image count exceeds the threshold
 */
export function isGuestSearchAvailable(
  galleries: Array<{ imageCount?: number | null }> | null | undefined
): boolean {
  if (!galleries || galleries.length === 0) return false

  if (galleries.length > GUEST_SEARCH.MIN_GALLERIES) return true

  const totalFiles = galleries.reduce(
    (sum, g) => sum + (Number(g.imageCount) || 0),
    0
  )
  return totalFiles > GUEST_SEARCH.MIN_FILES
}
