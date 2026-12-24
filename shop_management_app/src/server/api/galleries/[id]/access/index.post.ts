// Grant access to a guest for a gallery
import { db } from '~/lib/db'
import { galleryAccess, galleries } from '~/lib/gallery-schema'
import { userAccounts, ocAccounts } from '~/lib/auth-schema'
import { eq, and } from 'drizzle-orm'
import { getDisplayNameFromData } from '~/server/utils/auth'
import { requireGalleryOperator } from '~/server/utils/galleryOperator'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    if (user.role === 'guest') {
      throw createError({ statusCode: 403, statusMessage: 'Guests cannot grant access' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    if (!galleryId || isNaN(galleryId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery ID' })
    }

    const body = await readBody(event)
    const { guestUserId, grantedById } = body

    if (!guestUserId || typeof guestUserId !== 'number') {
      throw createError({ statusCode: 400, statusMessage: 'guestUserId is required' })
    }

    // Check gallery ownership
    const galleryResult = await db.select()
      .from(galleries)
      .where(eq(galleries.id, galleryId))
      .limit(1)

    if (!galleryResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Gallery not found' })
    }

    // Admin and user share the workspace: either may grant guest access to any
    // gallery. See server/utils/galleryOperator.ts.
    requireGalleryOperator(user as any)

    // Check if guest exists and is actually a guest
    const guestResult = await db.select()
      .from(userAccounts)
      .where(eq(userAccounts.id, guestUserId))
      .limit(1)

    if (!guestResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Guest user not found' })
    }

    if (guestResult[0].role !== 'guest') {
      throw createError({ statusCode: 400, statusMessage: 'User is not a guest' })
    }

    // Check if access already exists
    const existing = await db.select()
      .from(galleryAccess)
      .where(and(
        eq(galleryAccess.galleryId, galleryId),
        eq(galleryAccess.guestUserId, guestUserId)
      ))
      .limit(1)

    if (existing[0]) {
      throw createError({ statusCode: 409, statusMessage: 'Access already granted' })
    }

    // Grant access
    const grantedBy = grantedById || user.id
    const newAccess = await db.insert(galleryAccess)
      .values({
        galleryId,
        guestUserId,
        grantedById: grantedBy,
      })
      .returning()

    // Resolve the display names for the response.
    //
    // The insert can only ever return the junction's own columns, so returning it
    // directly left guestName/guestDisplayname/grantedByName undefined. The client
    // pushes that object straight into its access list, so the new row rendered as
    // "User 5" instead of the guest's real name — and the list only ever showed the
    // correct name after a full refetch.
    //
    // This mirrors GET /api/galleries/:id/access so both surfaces return the same
    // shape, and the client can append without a second round-trip.
    const [enriched] = await db
      .select({
        guestName: userAccounts.nextcloudUid,
        guestAccountData: ocAccounts.data,
      })
      .from(userAccounts)
      .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
      .where(eq(userAccounts.id, guestUserId))
      .limit(1)

    // The granter's display name, resolved separately rather than via a join: the
    // caller is already loaded (event.context.user), and this keeps the query above
    // to a single row instead of a correlated subquery over oc_accounts.
    let grantedByName: string | undefined
    if (grantedBy === user.id) {
      grantedByName = user.nextcloudUid
    } else {
      const [granter] = await db
        .select({
          uid: userAccounts.nextcloudUid,
          accountData: ocAccounts.data,
        })
        .from(userAccounts)
        .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
        .where(eq(userAccounts.id, grantedBy))
        .limit(1)

      grantedByName = granter?.accountData
        ? getDisplayNameFromData(granter.accountData) || undefined
        : granter?.uid
    }

    return {
      galleryId: newAccess[0].galleryId,
      guestUserId: newAccess[0].guestUserId,
      grantedById: newAccess[0].grantedById,
      grantedAt: newAccess[0].grantedAt.toISOString(),
      guestName: enriched?.guestName ?? guestResult[0].nextcloudUid,
      guestDisplayname: enriched?.guestAccountData
        ? getDisplayNameFromData(enriched.guestAccountData) || undefined
        : undefined,
      grantedByName,
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[grant-gallery-access] Error:', error)
    console.error('[grant-gallery-access] Error stack:', error.stack)
    throw createError({
      statusCode: 500,
      statusMessage: error.message || 'Failed to grant access'
    })
  }
})
