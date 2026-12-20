// Get filtered claims for admin/user dashboard
import { db } from '~/lib/db'
import { claims, annotations } from '~/lib/annotations-schema'
import { galleries } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { eq, and, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    // Only admin/user can access filtered claims
    if (user.role === 'guest') {
      throw createError({ statusCode: 403, statusMessage: 'Guests cannot access the claims dashboard' })
    }

    const query = getQuery(event)
    const status = (query.status as string) || 'all'

    // Build query with subqueries for annotation counts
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
        annotationsCount: sql<number>`(
          SELECT COUNT(*) FROM bre_annotations 
          WHERE bre_annotations.gallery_id = bre_claims.gallery_id 
          AND bre_annotations.file_id = bre_claims.file_id 
          AND bre_annotations.user_id = bre_claims.user_id
        )`.mapWith(Number),
        unansweredCount: sql<number>`(
          SELECT COUNT(*) FROM bre_annotations a
          WHERE a.gallery_id = bre_claims.gallery_id 
          AND a.file_id = bre_claims.file_id 
          AND a.user_id = bre_claims.user_id
          AND EXISTS (
            SELECT 1 FROM bre_annotation_messages m
            WHERE m.annotation_id = a.id
            AND m.user_id != a.user_id
            AND NOT EXISTS (
              SELECT 1 FROM bre_annotation_messages m2
              WHERE m2.annotation_id = a.id
              AND m2.user_id != a.user_id
              AND m2.created_at > m.created_at
            )
          )
        )`.mapWith(Number),
      })
      .from(claims)
      .leftJoin(galleries, eq(galleries.id, claims.galleryId))
      .leftJoin(ocFilecache, eq(ocFilecache.fileid, claims.fileId))
      .leftJoin(userAccounts, eq(userAccounts.id, claims.userId))

    // Apply status filter
    let filtered = result
    if (status !== 'all') {
      filtered = result.filter(row => row.status === status)
    }

    // Process results to extract filename
    return filtered.map(row => ({
      ...row,
      fileName: row.fileName || 'Unknown',
      previewUrl: '',
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch filtered claims' })
  }
})
