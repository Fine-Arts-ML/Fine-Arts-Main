// Guest "My Activity" dashboard — my likes
// Lists every image the caller has liked, with gallery + filename + thumbnail,
// scoped to galleries the caller can access.
import { db } from '~/lib/db'
import { likes } from '~/lib/annotations-schema'
import { galleries } from '~/lib/gallery-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { getAccessibleGalleryIds, filterByGalleryAccess, type Viewer } from '~/server/utils/guestScope'
import { eq, and, desc } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user as Viewer | null
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const query = getQuery(event)
    const galleryIdFilter = query.galleryId ? parseInt(String(query.galleryId), 10) : 0

    const accessibleGalleryIds = await getAccessibleGalleryIds(user)
    if (accessibleGalleryIds !== null && accessibleGalleryIds.length === 0) {
      return []
    }

    const conditions = [eq(likes.userId, user.id)]
    if (galleryIdFilter > 0) {
      conditions.push(eq(likes.galleryId, galleryIdFilter))
    }

    const rows = await db
      .select({
        id: likes.id,
        galleryId: likes.galleryId,
        galleryName: galleries.name,
        fileId: likes.fileId,
        fileName: ocFilecache.name,
        createdAt: likes.createdAt,
      })
      .from(likes)
      .leftJoin(galleries, eq(galleries.id, likes.galleryId))
      .leftJoin(ocFilecache, eq(ocFilecache.fileid, likes.fileId))
      .where(and(...conditions))
      .orderBy(desc(likes.createdAt))

    const visible = filterByGalleryAccess(rows, accessibleGalleryIds)

    return visible.map((row) => ({
      id: Number(row.id),
      galleryId: Number(row.galleryId),
      galleryName: row.galleryName || '',
      fileId: Number(row.fileId),
      fileName: row.fileName || 'Unknown',
      previewUrl: `/api/files/preview-proxy/${Number(row.fileId)}?x=160&y=160`,
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[my-activity/likes] Error:', error)
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch likes' })
  }
})