// Guest "My Activity" dashboard — my claims
// Lists the caller's own claims with status, scoped to accessible galleries.
import { db } from '~/lib/db'
import { claims } from '~/lib/annotations-schema'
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
    const status = query.status ? String(query.status) : 'all'
    const galleryIdFilter = query.galleryId ? parseInt(String(query.galleryId), 10) : 0

    const accessibleGalleryIds = await getAccessibleGalleryIds(user)
    if (accessibleGalleryIds !== null && accessibleGalleryIds.length === 0) {
      return []
    }

    const conditions = [eq(claims.userId, user.id)]
    if (galleryIdFilter > 0) {
      conditions.push(eq(claims.galleryId, galleryIdFilter))
    }

    const rows = await db
      .select({
        id: claims.id,
        galleryId: claims.galleryId,
        galleryName: galleries.name,
        fileId: claims.fileId,
        fileName: ocFilecache.name,
        status: claims.status,
        createdAt: claims.createdAt,
        updatedAt: claims.updatedAt,
        resolvedAt: claims.resolvedAt,
      })
      .from(claims)
      .leftJoin(galleries, eq(galleries.id, claims.galleryId))
      .leftJoin(ocFilecache, eq(ocFilecache.fileid, claims.fileId))
      .where(and(...conditions))
      .orderBy(desc(claims.createdAt))

    const visible = filterByGalleryAccess(rows, accessibleGalleryIds)

    const filtered = status !== 'all' ? visible.filter((r) => r.status === status) : visible

    return filtered.map((row) => ({
      id: Number(row.id),
      galleryId: Number(row.galleryId),
      galleryName: row.galleryName || '',
      fileId: Number(row.fileId),
      fileName: row.fileName || 'Unknown',
      previewUrl: `/api/files/preview-proxy/${Number(row.fileId)}?x=96&y=96`,
      status: row.status,
      createdAt: row.createdAt ? new Date(row.createdAt).toISOString() : null,
      updatedAt: row.updatedAt ? new Date(row.updatedAt).toISOString() : null,
      resolvedAt: row.resolvedAt ? new Date(row.resolvedAt).toISOString() : null,
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[my-activity/claims] Error:', error)
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch claims' })
  }
})