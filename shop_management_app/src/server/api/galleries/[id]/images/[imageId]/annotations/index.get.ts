// Get annotation threads for a gallery image
// Company-scoped: guests only see threads from their assigned companies
// Per-user unread state: hasUnanswered is based on the user's last read timestamp
import { db } from '~/lib/db'
import { annotations, annotationMessages, annotationReads } from '~/lib/annotations-schema'
import { userAccounts, userCompanies } from '~/lib/auth-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { eq, and, asc, or, isNull, inArray, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user as { id: number; role: string; allowedGalleryIds?: number[] }
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || isNaN(galleryId) || !imageId || isNaN(imageId)) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    // Thread resolution filter: 'false' (default) = active only, 'true' = archive only, 'all' = both
    const query = getQuery(event)
    const resolvedParam = query.resolved !== undefined ? String(query.resolved) : 'false'

    // Check user has access to this gallery
    const hasAccess = await checkGalleryAccess(event, galleryId, user)
    if (!hasAccess) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Build WHERE conditions for threads
    // Admins/users see all threads (including global ones with company_id=NULL)
    // Guests only see their company's threads
    let threadWhereConditions: any[] = [
      eq(annotations.galleryId, galleryId),
      eq(annotations.fileId, BigInt(imageId)),
    ]

    // Apply resolved filter
    if (resolvedParam === 'true') {
      threadWhereConditions.push(eq(annotations.isResolved, true))
    } else if (resolvedParam === 'false') {
      threadWhereConditions.push(eq(annotations.isResolved, false))
    }
    // 'all' = no filter (both active and resolved)

    if (user.role === 'guest') {
      // For guests, fetch their company IDs and filter
      const companyRows = await db
        .select({ companyId: userCompanies.companyId })
        .from(userCompanies)
        .where(eq(userCompanies.userId, user.id))

      if (companyRows.length === 0) {
        // No company assigned — return empty (no annotations visible)
        return []
      }

      const companyIds = companyRows.map(r => r.companyId)
      // Guests see their company's threads AND global threads (company_id=NULL)
      threadWhereConditions.push(
        or(
          inArray(annotations.companyId, companyIds),
          isNull(annotations.companyId)
        )
      )
    }
    // Admins/users: no additional company filter (they see everything)

    // Get all annotation threads for this image
    const threadResults = await db
      .select({
        id: annotations.id,
        galleryId: annotations.galleryId,
        fileId: annotations.fileId,
        userId: annotations.userId,
        userName: userAccounts.nextcloudUid,
        displayName: userAccounts.nextcloudUid,
        isEdited: annotations.isEdited,
        editedAt: annotations.editedAt,
        isResolved: annotations.isResolved,
        resolvedAt: annotations.resolvedAt,
        resolvedBy: annotations.resolvedBy,
        createdAt: annotations.createdAt,
      })
      .from(annotations)
      .leftJoin(userAccounts, eq(userAccounts.id, annotations.userId))
      .where(and(...threadWhereConditions))
      .orderBy(asc(annotations.createdAt))

    // Fetch the current user's read state for all threads in one query
    const threadIds = threadResults.map(t => t.id)
    const readRows = threadIds.length > 0
      ? await db
          .select({
            annotationId: annotationReads.annotationId,
            lastReadAt: annotationReads.lastReadAt,
          })
          .from(annotationReads)
          .where(and(
            eq(annotationReads.userId, user.id),
            inArray(annotationReads.annotationId, threadIds)
          ))
      : []
    const readMap = new Map<number, Date>(readRows.map(r => [r.annotationId, r.lastReadAt]))

    // Build thread objects with messages
    const threads: any[] = []

    for (const thread of threadResults) {
      // Get all messages for this thread
      const messages = await db
        .select({
          id: annotationMessages.id,
          annotationId: annotationMessages.annotationId,
          userId: annotationMessages.userId,
          userName: userAccounts.nextcloudUid,
          displayName: userAccounts.nextcloudUid,
          message: annotationMessages.message,
          createdAt: annotationMessages.createdAt,
          updatedAt: annotationMessages.updatedAt,
          isEdited: sql<boolean>`false`.mapWith(Boolean),
          editedAt: sql<string | null>`null`.mapWith(String),
        })
        .from(annotationMessages)
        .leftJoin(userAccounts, eq(userAccounts.id, annotationMessages.userId))
        .where(eq(annotationMessages.annotationId, thread.id))
        .orderBy(asc(annotationMessages.createdAt))

      // Per-user unread: messages from OTHER users posted AFTER this user's last read
      const lastRead = readMap.get(thread.id)
      const hasUnanswered = messages.some(m =>
        m.userId !== thread.userId &&
        (!lastRead || new Date(m.createdAt) > new Date(lastRead))
      )

      console.log(`[annotations GET] thread ${thread.id}: ${messages.length} messages:`,
        messages.map(m => ({ id: m.id, userId: m.userId, message: m.message })))

      threads.push({
        id: thread.id,
        galleryId: thread.galleryId,
        fileId: thread.fileId,
        initialUserId: thread.userId,
        initialUserName: thread.userName || '',
        initialDisplayName: thread.displayName || '',
        initialMessage: messages[0]?.message || '',
        isEdited: thread.isEdited,
        editedAt: thread.editedAt,
        isResolved: thread.isResolved,
        resolvedAt: thread.resolvedAt ? new Date(thread.resolvedAt).toISOString() : null,
        resolvedBy: thread.resolvedBy ? Number(thread.resolvedBy) : null,
        lastMessageAt: messages.length > 0 ? messages[messages.length - 1].createdAt : thread.createdAt,
        messageCount: messages.length,
        hasUnanswered,
        messages: messages.map(m => ({
          ...m,
          isEdited: false,
          editedAt: null,
        })),
      })
    }

    return threads
  } catch (error: any) {
    if (error.statusCode) throw error
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch annotations' })
  }
})

// Helper to check gallery access
async function checkGalleryAccess(event: any, galleryId: number, user: any): Promise<boolean> {
  if (user.role === 'admin' || user.role === 'user') {
    return true
  }
  // For guests, check both allowedGalleryIds AND bre_gallery_access table
  const allowedIds = user.allowedGalleryIds || []
  if (allowedIds.includes(galleryId)) {
    return true
  }
  // Check gallery access table for guest user
  const accessRows = await db
    .select()
    .from(galleryAccess)
    .where(
      and(
        eq(galleryAccess.galleryId, galleryId),
        eq(galleryAccess.guestUserId, user.id)
      )
    )
    .limit(1)
  return accessRows.length > 0
}
