// Get all claims by a user
import { db } from '~/lib/db'
import { claims } from '~/lib/annotations-schema'
import { userAccounts } from '~/lib/auth-schema'
import { galleries } from '~/lib/gallery-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const targetUserId = parseInt(getRouterParam(event, 'id') || '0', 10)

    if (!targetUserId || isNaN(targetUserId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid user ID' })
    }

    // Users can only see their own claims, admin can see all
    if (targetUserId !== user.id && user.role !== 'admin') {
      throw createError({ statusCode: 403, statusMessage: 'You can only view your own claims' })
    }

    // Get all claims with gallery and file info
    const result = await db
      .select({
        id: claims.id,
        galleryId: claims.galleryId,
        galleryName: galleries.name,
        fileId: claims.fileId,
        fileName: ocFilecache.filename,
        userId: claims.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        status: claims.status,
        createdAt: claims.createdAt,
        updatedAt: claims.updatedAt,
        resolvedBy: claims.resolvedBy,
        resolvedAt: claims.resolvedAt,
      })
      .from(claims)
      .leftJoin(galleries, eq(galleries.id, claims.galleryId))
      .leftJoin(ocFilecache, eq(ocFilecache.fileid, claims.fileId))
      .leftJoin(userAccounts, eq(userAccounts.id, claims.userId))
      .where(eq(claims.userId, targetUserId))
      .orderBy(claims.createdAt)

    return result
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch user claims' })
  }
})
