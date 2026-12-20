// Dashboard notifier: pushes per-viewer unread counter updates to connected
// dashboard users (admin/user) via their per-user SSE channels.
//
// Why per-viewer: unread counters are computed from each viewer's own
// last_read_at in bre_annotation_reads, so every viewer sees a different count.
// A broadcast to all clients would reset/increment the WRONG user's counters.
//
// Gallery access: dashboard users only see galleries they have access to
// (currently galleries they deployed; later, shared galleries). Viewers without
// access to the annotation's gallery are skipped.

import { db } from '~/lib/db'
import { annotations, annotationMessages, annotationReads } from '~/lib/annotations-schema'
import { galleryAccess } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq, and, sql, inArray } from 'drizzle-orm'
import { broadcastToDashboard, getDashboardUserIds } from './eventBus'

/**
 * Check whether a dashboard user has access to a gallery.
 * Mirrors the gallery access logic used by the annotation endpoints:
 * admin/user see everything they're allowed to; guests need bre_gallery_access.
 * For the dashboard (admin/user only), we check the gallery's creator and
 * the bre_gallery_access table.
 */
async function viewerHasGalleryAccess(viewerId: number, galleryId: number): Promise<boolean> {
  // Admins and users with full access see all galleries they deployed.
  // For now, treat any non-guest dashboard user as having access to all
  // galleries (matches the activity endpoint which returns all galleries).
  // TODO: restrict to galleries the user deployed once gallery sharing is finalized.
  const viewer = await db
    .select({ role: userAccounts.role })
    .from(userAccounts)
    .where(eq(userAccounts.id, viewerId))
    .limit(1)

  if (!viewer[0]) return false
  if (viewer[0].role === 'admin' || viewer[0].role === 'user') return true

  // Fallback: check bre_gallery_access (for future shared-gallery support)
  const accessRows = await db
    .select()
    .from(galleryAccess)
    .where(and(eq(galleryAccess.galleryId, galleryId), eq(galleryAccess.guestUserId, viewerId)))
    .limit(1)
  return accessRows.length > 0
}

/**
 * Compute the authoritative unread count for a single viewer on a thread.
 * = messages from OTHER users posted AFTER the viewer's last read.
 */
async function computeViewerUnreadCount(annotationId: number, viewerId: number): Promise<number> {
  const rows = await db.execute(sql.raw(`
    SELECT COUNT(*) AS cnt
    FROM bre_annotation_messages m
    WHERE m.annotation_id = ${annotationId}
      AND m.user_id <> ${viewerId}
      AND m.created_at > COALESCE(
        (SELECT r.last_read_at FROM bre_annotation_reads r
           WHERE r.annotation_id = ${annotationId} AND r.user_id = ${viewerId}),
        '1970-01-01'::timestamp)
  `))
  return Number((rows.rows[0] as any)?.cnt) || 0
}

/**
 * Notify all connected dashboard users about a change affecting a thread.
 * For each viewer with gallery access, computes their authoritative unread
 * count for the thread and sends it to their personal channel.
 *
 * Guests may also connect (via /api/my-activity/events). For a guest viewer we
 * only emit when the guest PARTICIPATES in the thread (started it or posted in
 * it) — otherwise their "My Activity" unread counter would be polluted with
 * threads they know nothing about. Admin/user viewers are unaffected.
 *
 * @param annotation - the annotation row (must include id, galleryId, fileId, userId)
 * @param eventType - 'unread_delta' (new message) or 'thread_read' (viewer read it)
 */
export async function notifyDashboardOfThreadChange(
  annotation: { id: number; galleryId: number; fileId: any; userId: number },
  eventType: 'unread_delta' | 'thread_read'
): Promise<void> {
  const viewerIds = getDashboardUserIds()
  if (viewerIds.length === 0) return

  const annotationId = annotation.id
  const galleryId = annotation.galleryId
  const fileId = Number(annotation.fileId)
  const threadUserId = annotation.userId

  // Roles of all connected viewers, resolved in one query
  const roleRows = await db
    .select({ id: userAccounts.id, role: userAccounts.role })
    .from(userAccounts)
    .where(inArray(userAccounts.id, viewerIds))
  const roleMap = new Map<number, string>(roleRows.map((r) => [Number(r.id), r.role]))

  // Guests only care about threads they participate in — resolve once per call
  let guestParticipants: Set<number> | null = null
  const needsParticipantCheck = viewerIds.some((id) => roleMap.get(id) === 'guest')
  if (needsParticipantCheck) {
    guestParticipants = await getThreadParticipantIds(annotationId)
  }

  for (const viewerId of viewerIds) {
    const viewerRole = roleMap.get(viewerId)

    // Guests only receive events for threads they participate in
    if (viewerRole === 'guest') {
      if (!guestParticipants?.has(viewerId)) continue
    }

    // Skip viewers without access to this gallery
    const hasAccess = await viewerHasGalleryAccess(viewerId, galleryId)
    if (!hasAccess) continue

    // Compute the authoritative unread count for this viewer
    const unreadCount = await computeViewerUnreadCount(annotationId, viewerId)

    broadcastToDashboard(viewerId, {
      type: eventType === 'thread_read' ? 'thread_read' : 'annotation_unread_delta',
      annotationId,
      galleryId,
      fileId,
      threadUserId,
      viewerId,
      unreadCount,
    })
  }
}

/**
 * Set of user ids participating in the given thread: the thread author plus
 * everyone who posted a message in it.
 */
async function getThreadParticipantIds(annotationId: number): Promise<Set<number>> {
  const rows = await db.execute(sql`
    SELECT user_id FROM bre_annotations WHERE id = ${annotationId}
    UNION
    SELECT user_id FROM bre_annotation_messages WHERE annotation_id = ${annotationId}
  `)
  return new Set((rows.rows as any[]).map((r) => Number(r.user_id)))
}
