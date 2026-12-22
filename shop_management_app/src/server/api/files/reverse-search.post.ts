/**
 * Reverse image search using perceptual hashing.
 *
 * Accepts an uploaded image, calculates hashes via the hash-calc microservice,
 * and returns the closest matches from the database.
 *
 * Request Body: multipart/form-data
 *   - image: Uploaded image file
 *   - hashMethod: One of 'whash', 'ahash', 'phash', 'average'
 *
 * SOURCE OF TRUTH (changed 2026-12-22)
 * Names and preview URLs used to come from bre_advance_index via
 *   INNER JOIN bre_advance_index ai ON h.id = ai.fileid::text
 * That table is a stale copy of Nextcloud metadata with no writer in this codebase.
 * The join now targets oc_filecache directly.
 *
 * IMPORTANT — the scope is applied EXPLICITLY here. Previously this endpoint
 * inherited the 1517-file restriction *by accident*, because bre_advance_index
 * happened to contain only the admin-configured folders. Repointing the join at
 * all of oc_filecache without a scope clause would have silently widened reverse
 * search to the entire Nextcloud instance. See buildFileBrowserScopeClause().
 *
 * Preview URLs are now derived from the file id via buildPreviewUrl() rather than
 * extracted out of a stored preview_url string.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'
import { buildFileBrowserScopeClause } from '~/server/utils/indexFolderScope'
import { buildPreviewUrl } from '~/server/utils/preview'

interface HashResult {
  whash: string
  ahash: string
  phash: string
}

/**
 * Calculate Hamming distance between two hex hash strings.
 * Each hex char = 4 bits, so we XOR the bit representations.
 * Uses a lookup table for popcount to avoid BigInt (not available in ES2019).
 */
function hexHammingDistance(hex1: string, hex2: string): number {
  // XOR the hex values as 64-bit unsigned integers
  // Split into two 32-bit parts to avoid floating point issues
  const high1 = parseInt(hex1.substring(0, 8), 16)
  const low1 = parseInt(hex1.substring(8, 16), 16)
  const high2 = parseInt(hex2.substring(0, 8), 16)
  const low2 = parseInt(hex2.substring(8, 16), 16)
  
  const xorHigh = high1 ^ high2
  const xorLow = low1 ^ low2
  
  // Popcount using lookup table
  const table = [0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4]
  function popcount(n: number): number {
    let count = 0
    while (n) {
      count += table[n & 0xF]
      n >>>= 4
    }
    return count
  }
  
  return popcount(xorHigh) + popcount(xorLow)
}

/**
 * Calculate hashes by calling the hash-calc microservice.
 */
async function calculateHashes(imageBuffer: Buffer, hashMethod: string): Promise<HashResult> {
  const hashServiceUrl = process.env.HASH_SERVICE_URL || 'http://localhost:8078'
  
  console.log('[reverse-search] Hash service URL:', hashServiceUrl)
  console.log('[reverse-search] Image size:', imageBuffer.length, 'bytes')
  
  const b64Data = imageBuffer.toString('base64')
  
  const response = await $fetch(`${hashServiceUrl}/api/v1/hash/calculate`, {
    method: 'POST',
    body: {
      image: b64Data,
      hashMethod
    }
  })
  
  console.log('[reverse-search] Hash calculation response:', JSON.stringify(response))
  return response as HashResult
}

export default defineEventHandler(async (event: any) => {
  const formData = await readMultipartFormData(event)
  
  // Extract hashMethod from formData (it's part of the multipart data)
  const hashMethodField = formData?.find(f => f.name === 'hashMethod')
  const hashMethod = hashMethodField ? hashMethodField.data.toString('utf-8') : 'whash'

  const validMethods = ['whash', 'ahash', 'phash', 'average']
  if (!validMethods.includes(hashMethod)) {
    throw createError({
      statusCode: 400,
      statusMessage: `Invalid hash method: ${hashMethod}. Must be one of: ${validMethods.join(', ')}`,
    })
  }

  const imageField = formData?.find(f => f.name === 'image')
  if (!imageField) {
    throw createError({ statusCode: 400, statusMessage: 'Image is required' })
  }

  if (!imageField.data || !Buffer.isBuffer(imageField.data)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid image data' })
  }

  // Calculate hashes via hash-calc microservice
  let hashes: HashResult
  try {
    hashes = await calculateHashes(imageField.data, hashMethod)
  } catch (error: any) {
    console.error('[reverse-search] Hash calculation failed:', error.message)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to calculate hashes',
      data: error.message || 'Hash service unavailable',
    })
  }

  // Fail closed: without configured folders there is no defined search corpus.
  const scopeClause = await buildFileBrowserScopeClause()
  if (!scopeClause) {
    console.warn('[reverse-search] No folders configured in App Settings -> Browse; returning 0 results')
    return []
  }

  try {
    console.log('[reverse-search] Starting database query...')
    console.log('[reverse-search] Hashes:', JSON.stringify(hashes))
    console.log('[reverse-search] Hash method:', hashMethod)

    const previewSize = 540

    // Query all hashes with their distances computed in JavaScript.
    // We fetch all rows and sort client-side since hamming_distance function doesn't exist.
    //
    // bre_hashes.id is text; oc_filecache.fileid is bigint. The cast is on the
    // filecache side (fileid::text) so the comparison stays text-to-text — casting
    // the other way raises "operator does not exist: bigint = text".
    //
    // The scope clause is REQUIRED here. Without it this searches every image in
    // the whole Nextcloud instance, whereas the old bre_advance_index join
    // implicitly limited it to the admin-configured folders.
    const allMatchesResult = await db.execute(sql`
      SELECT
        h.id AS "fileId",
        fc.name AS "filename",
        dn.display_name AS "displayName",
        h.w_hash,
        h.a_hash,
        h.p_hash
      FROM bre_hashes h
      INNER JOIN oc_filecache fc ON h.id = fc.fileid::text
      LEFT JOIN bre_display_name_index dni ON h.id = dni.file_id
      LEFT JOIN bre_display_names dn ON dni.display_name_id = dn.display_name_id
      WHERE ${scopeClause}
    `)

    const allRows = ((allMatchesResult as any).rows || []) as Array<{
      fileId: string
      filename: string
      displayName: string | null
      w_hash: string
      a_hash: string
      p_hash: string
    }>

    console.log('[reverse-search] Fetched', allRows.length, 'rows from database')

    // Compute hamming distances client-side
    // Use min(whash, ahash, phash) as the ranking metric to match Streamlit app behavior
    const rowsWithDistance = allRows
      .filter(row => row.w_hash && row.a_hash && row.p_hash) // Skip rows with NULL hashes
      .map(row => {
        const whashDist = hexHammingDistance(hashes.whash, row.w_hash)
        const ahashDist = hexHammingDistance(hashes.ahash, row.a_hash)
        const phashDist = hexHammingDistance(hashes.phash, row.p_hash)
        
        // Use minimum distance across all hash methods for ranking
        // This ensures identical images are always found (at least one hash will show distance 0)
        const minDistance = Math.min(whashDist, ahashDist, phashDist)
        
        return {
          ...row,
          whash_distance: String(whashDist),
          ahash_distance: String(ahashDist),
          phash_distance: String(phashDist),
          minDistance
        }
      })

    // Sort by minimum distance for initial ranking (matching Streamlit app ranking logic)
    rowsWithDistance.sort((a, b) => a.minDistance - b.minDistance)

    const top10 = rowsWithDistance.slice(0, 10)

    // Re-sort by selected hash method for display (matching Streamlit app behavior)
    // The Streamlit app uses the hash type selector to re-sort results for display
    const hashMethodColumnMap: Record<string, string> = {
      whash: 'whash_distance',
      ahash: 'ahash_distance',
      phash: 'phash_distance',
    }

    if (hashMethod in hashMethodColumnMap) {
      const column = hashMethodColumnMap[hashMethod]
      top10.sort((a, b) => parseInt(a[column], 10) - parseInt(b[column], 10))
    }

    // Preview URLs are DERIVED from the file id. There is no preview_url column to
    // transform any more — oc_filecache never had one, and the old value was only
    // ever a roundabout way of storing the id we already hold.
    const transformed = top10.map(row => ({
      ...row,
      previewUrl: buildPreviewUrl(row.fileId, previewSize),
    }))

    // Build final result: best match first, then other 9
    const results = []

    if (transformed.length > 0) {
      const bm = transformed[0]
      const original = top10[0]
      const whashDist = parseInt(original.whash_distance, 10)
      const ahashDist = parseInt(original.ahash_distance, 10)
      const phashDist = parseInt(original.phash_distance, 10)
      const minDist = Math.min(whashDist, ahashDist, phashDist)
      
      results.push({
        fileId: bm.fileId,
        filename: bm.filename,
        displayName: bm.displayName,
        previewUrl: bm.previewUrl,
        whashDistance: whashDist,
        ahashDistance: ahashDist,
        phashDistance: phashDist,
        combinedDistance: minDist,
        rank: 1,
        isBestMatch: true,
      })
    }

    transformed.slice(1).forEach((row: any, index: number) => {
      const original = top10[index + 1]
      const whashDist = parseInt(original.whash_distance, 10)
      const ahashDist = parseInt(original.ahash_distance, 10)
      const phashDist = parseInt(original.phash_distance, 10)
      const minDist = Math.min(whashDist, ahashDist, phashDist)

      results.push({
        fileId: row.fileId,
        filename: row.filename,
        displayName: row.displayName,
        previewUrl: row.previewUrl,
        whashDistance: whashDist,
        ahashDistance: ahashDist,
        phashDistance: phashDist,
        combinedDistance: minDist,
        rank: index + 2,
        isBestMatch: false,
      })
    })

    console.log('[reverse-search] Returning', results.length, 'results')
    return results
  } catch (error: any) {
    console.error('[reverse-search] Error:', error)
    console.error('[reverse-search] Error stack:', error.stack)
    // No pool.end() here any more — the query runs on the shared drizzle singleton
    // from lib/db.ts, which owns its own connection lifecycle.
    throw createError({
      statusCode: 500,
      statusMessage: 'Reverse search failed',
      data: error.message,
    })
  }
})
