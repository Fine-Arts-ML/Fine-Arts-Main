/**
 * Server-side utility for building Nextcloud preview URLs.
 *
 * The Nextcloud preview endpoint requires authentication, so previews are served
 * through a local proxy that adds Basic Auth server-side:
 *   /api/files/preview-proxy/{fileId}?x=64&y=64
 *
 * PREFERRED (2026-12-22): use buildPreviewUrl(fileId, size) below. It derives the
 * proxy URL straight from the file id.
 *
 * LEGACY: transformPreviewUrl() / transformPreviewUrls() parse a stored
 * `preview_url` string of the form `/core/preview?fileId=2158&{prevsize}`. That
 * shape came from the bre_advance_index preview_url column, which was RETIRED on
 * 2026-12-22 — oc_filecache has no such column, and the string only ever contained
 * the file id the caller already had. These two functions are kept only because the
 * RAG service still emits that shape (see py-code/rag_search/database.py); new
 * endpoints must not use them.
 */

/**
 * Extract the fileId from a raw preview_url.
 * Expected format: /core/preview?fileId=2158&{prevsize}
 *
 * @param rawPreviewUrl - The raw preview_url from the database
 * @returns The fileId, or null if not found
 */
function extractFileId(rawPreviewUrl: string): string | null {
  const match = rawPreviewUrl.match(/fileId=(\d+)/)
  return match ? match[1] ?? null : null
}

/**
 * LEGACY — parse a stored preview_url string into a local proxy URL.
 *
 * Prefer buildPreviewUrl(). No endpoint in this codebase stores preview URLs any
 * more; bre_advance_index.preview_url was retired on 2026-12-22.
 *
 * @param rawPreviewUrl - A legacy preview_url string (e.g. "/core/preview?fileId=2158&{prevsize}")
 * @param size - The dimension size in pixels (used for both x and y)
 * @returns The proxy URL, or null if rawPreviewUrl is null/empty or fileId cannot be extracted
 */
export function transformPreviewUrl(rawPreviewUrl: string | null, size: number = 64): string | null {
  if (!rawPreviewUrl || rawPreviewUrl.trim() === '') {
    return null
  }

  const fileId = extractFileId(rawPreviewUrl)
  if (!fileId) {
    console.warn('[transformPreviewUrl] Could not extract fileId from:', rawPreviewUrl)
    return null
  }
  
  return `/api/files/preview-proxy/${fileId}?x=${size}&y=${size}`
}

/**
 * LEGACY — transform an array of objects that have a previewUrl property.
 *
 * Prefer attachPreviewUrls() below, which derives from fileId rather than parsing.
 *
 * @param items - Array of objects with previewUrl property
 * @param size - The dimension size in pixels
 * @returns The same array with previewUrl properties transformed
 */
export function transformPreviewUrls<T extends { previewUrl?: string | null }>(items: T[], size: number = 64): T[] {
  for (const item of items) {
    if (item.previewUrl) {
      item.previewUrl = transformPreviewUrl(item.previewUrl, size)
    }
  }
  return items
}

/**
 * Build a local preview-proxy URL directly from a file id.
 *
 * ADDED 2026-12-22. The file-browser endpoints used to read `preview_url` out of
 * bre_advance_index purely so that transformPreviewUrl() could regex the fileId
 * back OUT of it — a column whose entire content is the file id it already had:
 *
 *     /core/preview?fileId=2158&{prevsize}
 *
 * With that table retired, endpoints read oc_filecache (which has no preview_url
 * column) and derive the proxy URL here instead. This matches what the client
 * already does in files.vue (getPreviewUrl / getEnlargedPreviewUrl) and what
 * files-with-tags.get.ts does server-side, so all three now agree on one shape.
 *
 * The proxy handles Nextcloud Basic Auth server-side and returns 404 when the
 * file has no cached preview — the UI already falls back in that case.
 *
 * @param fileId - oc_filecache.fileid
 * @param size - The dimension size in pixels (used for both x and y)
 * @returns The proxy URL, or null when fileId is missing/not numeric
 */
export function buildPreviewUrl(fileId: string | number | null | undefined, size: number = 540): string | null {
  if (fileId === null || fileId === undefined) return null

  const id = String(fileId).trim()
  if (!/^\d+$/.test(id)) {
    console.warn('[buildPreviewUrl] fileId is not numeric:', fileId)
    return null
  }

  return `/api/files/preview-proxy/${id}?x=${size}&y=${size}`
}

/**
 * Build preview URLs for an array of rows that each carry a `fileId`.
 *
 * Unlike transformPreviewUrls() this REPLACES the field rather than rewriting an
 * existing one, because the source rows come from oc_filecache and have no
 * preview_url to transform.
 *
 * @param rows - Array of objects with a fileId property
 * @param size - The dimension size in pixels
 * @returns The same array with previewUrl properties populated
 */
export function attachPreviewUrls<T extends { fileId?: string | number | null; previewUrl?: string | null }>(
  rows: T[],
  size: number = 540
): T[] {
  for (const row of rows) {
    row.previewUrl = buildPreviewUrl(row.fileId, size) ?? undefined
  }
  return rows
}
