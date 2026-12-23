// Get list of guests with access to a gallery
import { db } from '~/lib/db'
import { galleryAccess, galleries } from '~/lib/gallery-schema'
import { userAccounts, ocAccounts } from '~/lib/auth-schema'
import { eq, sql } from 'drizzle-orm'
import { getDisplayNameFromData } from '~/server/utils/auth'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    if (!galleryId || isNaN(galleryId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery ID' })
    }

    // Check access - user must own gallery or be admin to view access list
    if (user.role === 'guest') {
      throw createError({ statusCode: 403, statusMessage: 'Guests cannot view access lists' })
    }

    const galleryResult = await db.select()
      .from(galleries)
      .where(eq(galleries.id, galleryId))
      .limit(1)

    if (!galleryResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Gallery not found' })
    }

    if (user.role !== 'admin' && galleryResult[0].createdById !== user.id) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have permission to manage this gallery' })
    }

    // Access list with BOTH the guest's and the granter's identity.
    //
    // grantedByName was never selected here, so the client's
    // `entry.grantedByName || 'Admin'` always took its fallback branch and every row
    // read "Admin" regardless of who actually granted it. Resolved via a correlated
    // subquery rather than a second join on oc_accounts: the query already joins
    // oc_accounts for the GUEST, and joining the same table twice under different
    // aliases is the kind of thing Drizzle resolves ambiguously.
    const accessList = await db.select({
      galleryId: galleryAccess.galleryId,
      guestUserId: galleryAccess.guestUserId,
      grantedById: galleryAccess.grantedById,
      grantedAt: galleryAccess.grantedAt,
      guestName: userAccounts.nextcloudUid,
      guestAccountData: ocAccounts.data,
      granterUid: sql<string | null>`(
        SELECT g.nextcloud_uid FROM ${userAccounts} g WHERE g.id = ${galleryAccess.grantedById}
      )`,
      granterAccountData: sql<string | null>`(
        SELECT a.data FROM ${ocAccounts} a
        INNER JOIN ${userAccounts} g ON g.nextcloud_uid = a.uid
        WHERE g.id = ${galleryAccess.grantedById}
      )`,
    }).from(galleryAccess)
      .leftJoin(userAccounts, eq(galleryAccess.guestUserId, userAccounts.id))
      .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
      .where(eq(galleryAccess.galleryId, galleryId))

    return accessList.map(a => ({
      galleryId: a.galleryId,
      guestUserId: a.guestUserId,
      grantedById: a.grantedById,
      grantedAt: a.grantedAt.toISOString(),
      guestName: a.guestName,
      guestDisplayname: a.guestAccountData
        ? getDisplayNameFromData(a.guestAccountData) || undefined
        : undefined,
      // Display name first, uid as the fallback — matching how guests are rendered,
      // so the two columns are comparable.
      grantedByName: (a.granterAccountData
        ? getDisplayNameFromData(a.granterAccountData)
        : '') || a.granterUid || undefined,
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[get-gallery-access] Error:', error)
    throw createError({ statusCode: 500, statusMessage: 'Failed to fetch access list' })
  }
})
