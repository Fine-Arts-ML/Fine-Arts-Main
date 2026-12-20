// Get all likes by a user
import { db } from '~/lib/db'
import { likes } from '~/lib/annotations-schema'
import { userAccounts } from '~/lib/auth-schema'
import { galleries } from '~/lib/gallery-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { eq, and } from 'drizzle-orm'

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

    // Users can only see their own likes, admin can see all
    if (targetUserId !== user.id && user.role !== 'admin') {
      throw createError({ statusCode: 403, statusMessage: 'You can only view your own likes' })
    }

    // Get all likes with gallery and file info
    const result = await db
      .select({
        id: likes.id,
        galleryId: likes.galleryId,
        galleryName: galleries.name,
        fileId: likes.fileId,
        fileName: ocFilecache.filename,
        userId: likes.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        createdAt: likes.createdAt,
      })
      .from(likes)
      .leftJoin(galleries, eq(galleries.id, likes.galleryId))
      .leftJoin(ocFilecache, eq(ocFilecache.fileid, likes.fileId))
      .leftJoin(userAccounts, eq(userAccounts.id, likes.userId))
      .where(eq(likes.userId, targetUserId))
      .orderBy(likes.createdAt)

    return result
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch user likes' })
  }
})
