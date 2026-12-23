/**
 * Formatting helpers shared by the two semantic-search surfaces
 * (/files for operators, /search-artwork for guests).
 *
 * Extracted rather than copied: the similarity badge means the same thing on both
 * pages, and the alternative is a second implementation that drifts.
 */

/**
 * Render a cosine similarity as a percentage, e.g. 0.8734 -> "87.3%".
 *
 * Mirrors the local helper that /files has always used, so the two surfaces show
 * the same number the same way.
 */
export function formatSimilarity(score: number): string {
  return (score * 100).toFixed(1) + '%'
}