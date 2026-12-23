// GET /api/galleries/guest-access
//
// A directory of which GUESTS can reach which GALLERIES — the inverse of
// /api/galleries/:id/access, which answers "who is in this gallery?".
//
// Why this exists: the gallery list could search galleries by name, but there was no
// way to ask "what does this guest have access to?" once more than one user was
// registered. Answering it required walking every gallery's access panel.
//
// Both access sources are reported (see galleryAccessLookup.ts) and tagged with
// `source`, because only bre_gallery_access grants are revocable from the UI.

import { buildGalleryGuestAccessRows } from '~/server/utils/galleryAccessLookup'
import { requireOperator } from '~/server/utils/requireRole'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    // Guests must never enumerate who has access to what.
    requireOperator(user)

    const query = getQuery(event)
    const search = typeof query.search === 'string' ? query.search.trim().toLowerCase() : ''
    const galleryId = parseId(query.galleryId)

    let rows = await buildGalleryGuestAccessRows(user as any)

    // Optional: narrow to one gallery (used by the gallery detail surface).
    if (galleryId) {
      rows = rows
        .map((r) => ({ ...r, galleries: r.galleries.filter((g) => g.id === galleryId) }))
        .filter((r) => r.galleries.length > 0)
        .map((r) => ({
          ...r,
          galleryCount: r.galleries.length,
          grantedCount: r.galleries.filter((g) => g.source === 'granted').length,
          allowListCount: r.galleries.filter((g) => g.source === 'allow-list').length,
        }))
    }

    // Optional: match on guest display name, uid, or any gallery name.
    if (search) {
      rows = rows.filter(
        (r) =>
          r.displayName.toLowerCase().includes(search) ||
          r.uid.toLowerCase().includes(search) ||
          r.galleries.some((g) => g.name.toLowerCase().includes(search))
      )
    }

    return {
      guests: rows,
      total: rows.length,
      totals: {
        guests: rows.length,
        grants: rows.reduce((sum, r) => sum + r.grantedCount, 0),
        allowListOnly: rows.reduce((sum, r) => sum + r.allowListCount, 0),
      },
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[gallery-guest-access] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch guest access',
    })
  }
})

/** Parse an optional positive integer query param; anything else is ignored. */
function parseId(value: unknown): number | null {
  const n = Number(Array.isArray(value) ? value[0] : value)
  return Number.isInteger(n) && n > 0 ? n : null
}