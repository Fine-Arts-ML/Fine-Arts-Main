// Guest "My Activity" dashboard — summary stats
// Returns the counts shown in the stat strip: likes, claim statuses, unread
// messages and participating threads. Scoped strictly to the calling viewer.
import { db } from '~/lib/db'
import { likes, claims } from '~/lib/annotations-schema'
import {
  getAccessibleGalleryIds,
  filterByGalleryAccess,
  getParticipatedAnnotationIds,
  computeTotalUnread,
  chunk,
  type Viewer,
} from '~/server/utils/guestScope'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user as Viewer | null
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const accessibleGalleryIds = await getAccessibleGalleryIds(user)
    if (accessibleGalleryIds !== null && accessibleGalleryIds.length === 0) {
      // No gallery access at all → everything is zero
      return {
        totalLikes: 0,
        pendingClaims: 0,
        claimedClaims: 0,
        declinedClaims: 0,
        unreadMessages: 0,
        threads: 0,
      }
    }

    // --- Likes ---
    const likeRows = await db
      .select({ galleryId: likes.galleryId })
      .from(likes)
      .where(eq(likes.userId, user.id))
    const totalLikes = filterByGalleryAccess(likeRows, accessibleGalleryIds).length

    // --- Claims ---
    const claimRows = await db
      .select({ galleryId: claims.galleryId, status: claims.status })
      .from(claims)
      .where(eq(claims.userId, user.id))
    const myClaims = filterByGalleryAccess(claimRows, accessibleGalleryIds)
    const pendingClaims = myClaims.filter((c) => c.status === 'pending').length
    const claimedClaims = myClaims.filter((c) => c.status === 'claimed').length
    const declinedClaims = myClaims.filter((c) => c.status === 'declined').length

    // --- Annotation threads ---
    const annotationIds = await getParticipatedAnnotationIds(user)
    const threads = annotationIds.length

    let unreadMessages = 0
    for (const group of chunk(annotationIds)) {
      unreadMessages += await computeTotalUnread(user.id, group)
    }

    return {
      totalLikes,
      pendingClaims,
      claimedClaims,
      declinedClaims,
      unreadMessages,
      threads,
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[my-activity/summary] Error:', error)
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch summary' })
  }
})