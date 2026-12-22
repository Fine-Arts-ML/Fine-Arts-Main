/**
 * Proxy endpoint for fetching Nextcloud preview images with authentication.
 *
 * The Nextcloud /core/preview endpoint requires Basic Auth, so we proxy the
 * request through this endpoint which adds the credentials.
 *
 * Query parameters:
 *   - size: Image dimension (default: 64)
 *   - x: Custom width (overrides size)
 *   - y: Custom height (overrides size)
 *
 * FALLBACK FOR FILES NEXTCLOUD CANNOT PREVIEW (added 2026-12-22)
 * --------------------------------------------------------------
 * `/core/preview` returns **404** for some genuine images — verified on the live
 * instance for several `.tiff` files (e.g. `big brushes 24 1.tiff`, 11 MB). Every
 * one of them rendered as a blank tile, and the AI generator pipeline failed on the
 * same files for the same reason.
 *
 * The original is always reachable over WebDAV, so on a 404 this endpoint now:
 *
 *   1. looks up the file's path and mtime in oc_filecache
 *   2. fetches the ORIGINAL via WebDAV
 *   3. asks the hash-calc service to render a downscaled JPEG
 *   4. caches the result on disk, keyed by fileId + size + mtime
 *
 * When that whole chain fails, a clean error is returned rather than a 500 — the
 * client already draws its own fallback (see the shared FileImage component), so a
 * broken-image icon is never shown.
 *
 * Plan: plans/preview-fallback-for-files-without-previews.md
 */

import { Buffer } from 'buffer'
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const fileId = getRouterParam(event, 'fileId')
    const size = parseInt(getQuery(event).size as string || '64', 10)
    const x = parseInt((getQuery(event).x as string) || String(size), 10)
    const y = parseInt((getQuery(event).y as string) || String(size), 10)

    if (!fileId) {
      throw createError({
        statusCode: 400,
        statusMessage: 'fileId is required',
      })
    }

    const ncHost = process.env.NC_HOST || 'localhost'
    const ncAcc = process.env.NC_ACC || ''
    const ncPass = process.env.NC_PASS || ''

    const ncPort = process.env.NC_PORT || '8080'
    const ncBase = `http://${ncHost}:${ncPort}`
    const authHeader = `Basic ${Buffer.from(`${ncAcc}:${ncPass}`).toString('base64')}`

    // Longest edge requested — used for both the preview call and the render.
    const targetSize = Math.max(x, y)

    // Construct the Nextcloud preview URL
    const previewUrl = `${ncBase}/core/preview?fileId=${fileId}&x=${x}&y=${y}`

    console.log(`[preview-proxy] Fetching preview for fileId=${fileId}, x=${x}, y=${y}`)

    try {
      // Fetch the preview from Nextcloud with Basic Auth
      const response = await $fetch(previewUrl, {
        method: 'GET',
        headers: { 'Authorization': authHeader },
        responseType: 'blob',
      })

      // Set appropriate content type headers
      if (response instanceof Blob) {
        const contentType = response.type || 'image/jpeg'
        setHeader(event, 'Content-Type', contentType)
        setHeader(event, 'Cache-Control', 'public, max-age=3600')

        // Convert blob to buffer and return
        const buffer = Buffer.from(await response.arrayBuffer())
        return buffer
      }

      // If response is already a buffer/arraybuffer
      if (Buffer.isBuffer(response) || Array.isArray(response)) {
        setHeader(event, 'Content-Type', 'image/jpeg')
        setHeader(event, 'Cache-Control', 'public, max-age=3600')
        return response
      }

      throw createError({
        statusCode: 500,
        statusMessage: 'Failed to process preview image',
      })
    } catch (previewError: any) {
      // Nextcloud has no preview for this file. Rather than passing a 404 through —
      // which renders as a blank tile — try to render the ORIGINAL ourselves.
      //
      // Only a 404 triggers the fallback. A 401/500 means something is genuinely
      // wrong with the request or the Nextcloud connection, and silently retrying
      // would hide it.
      if (previewError?.statusCode !== 404) throw previewError

      console.log(`[preview-proxy] No Nextcloud preview for fileId=${fileId}; attempting WebDAV render`)

      const rendered = await renderFromOriginal(fileId, targetSize, ncBase, authHeader, ncAcc)

      if (rendered) {
        setHeader(event, 'Content-Type', 'image/jpeg')
        // Rendered previews are expensive to produce, so cache them longer than a
        // plain passthrough. The render service keys its disk cache on mtime, so an
        // edited file still gets a fresh image.
        setHeader(event, 'Cache-Control', 'public, max-age=86400')
        setHeader(event, 'X-Preview-Source', 'rendered')
        return rendered
      }

      // Could not render either. Return a clean 404 with a short code so the client
      // can show its own fallback rather than a broken-image icon.
      throw createError({
        statusCode: 404,
        statusMessage: 'NO-PREVIEW',
      })
    }
  } catch (error: any) {
    // Re-throw anything the handler itself raised (validation, createError).
    if (error?.statusCode) throw error

    console.error('[preview-proxy] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch preview',
      data: error?.message,
    })
  }
})

/**
 * Ask the hash-calc service to render a file's ORIGINAL, which it fetches itself.
 *
 * Returns JPEG bytes, or null when any step fails. Never throws — a failed render
 * must not turn into a 500 for the whole page.
 *
 * WHY THE SERVICE FETCHES RATHER THAN THE APP
 * -------------------------------------------
 * An earlier version had this endpoint download the original over WebDAV and POST
 * it as base64. That hit a hard V8 ceiling: strings are capped at ~0x1fffffe8 chars
 * (~512 MB) and base64 inflates by 4/3, so any file above roughly 384 MB cannot be
 * encoded at all. Measured on this deployment, the 1,431,758,117-byte file (fileid
 * 626) failed with:
 *
 *     RangeError: Cannot create a string longer than 0x1fffffe8 characters
 *
 * Handing the render service the URL instead keeps the bytes out of any JavaScript
 * string entirely, removing the ceiling. It also saves a full round-trip of the
 * file through the app's memory.
 *
 * The Nextcloud credentials ride along in `authHeader` — the same credentials this
 * endpoint already holds. Nothing is granted to the service that the app does not
 * already have.
 */
async function renderFromOriginal(
  fileId: string,
  size: number,
  ncBase: string,
  authHeader: string,
  ncAcc: string,
): Promise<Buffer | null> {
  try {
    // 1. path + mtime from oc_filecache. The mtime is part of the render cache key,
    //    so an edited file produces a new key instead of a stale thumbnail.
    const rows = await db.execute(sql`
      SELECT path, mtime FROM oc_filecache WHERE fileid = ${Number(fileId)}::bigint LIMIT 1
    `)
    const row = (rows as any).rows?.[0]
    if (!row?.path) {
      console.warn(`[preview-proxy] fileId=${fileId} not found in oc_filecache`)
      return null
    }

    // 2. Build the WebDAV URL. oc_filecache.path is internal ('files/Bre/...');
    //    the DAV path drops the leading 'files/' segment.
    const davPath = String(row.path).replace(/^files\//, '')
    const davUrl = `${ncBase}/remote.php/dav/files/${encodeURIComponent(ncAcc)}/${encodeURI(davPath)}`

    // 3. Hand the URL to the render service. It streams the file to disk itself and
    //    runs the pyvips/Pillow decoder chain, so this endpoint stays thin and no
    //    large payload ever enters Node's heap.
    const hashServiceUrl = process.env.HASH_SERVICE_URL || 'http://localhost:8078'
    const res = await $fetch<Buffer>(`${hashServiceUrl}/api/v1/image/render`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: {
        url: davUrl,
        authHeader,
        size,
        fileId: String(fileId),
        mtime: row.mtime != null ? String(row.mtime) : undefined,
      },
      responseType: 'arrayBuffer',
    })

    return Buffer.from(res)
  } catch (error: any) {
    // A 422 from the render service means the image could not be decoded, or the
    // URL could not be fetched — expected outcomes for some files, not bugs.
    const status = error?.statusCode
    console.warn(
      `[preview-proxy] render failed for fileId=${fileId}: ${status ?? ''} ${error?.data?.detail?.errorCode || error?.message || error}`,
    )
    return null
  }
}
