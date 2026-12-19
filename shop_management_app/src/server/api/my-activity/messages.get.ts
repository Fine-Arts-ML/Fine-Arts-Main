// Guest "My Activity" dashboard — new/reply messages feed
// Lists the annotation threads the guest participates in (started or replied to),
// newest activity first, with a per-thread unread count and the latest message
// preview. Strictly scoped: only the guest's own threads, only accessible galleries.
import { db } from '~/lib/db'
import { annotations, annotationMessages, annotationReads } from '~/lib/annotations-schema'
import { galleries } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import {
  getAccessibleGalleryIds,
  filterByGalleryAccess,
  getParticipatedAnnotationIds,
  chunk,
  type Viewer,
} from '~/server/utils/guestScope'
import { eq, and, inArray, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user as Viewer | null
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const query = getQuery(event)
    const unreadOnly = String(query.unreadOnly || '') === 'true'
    const galleryIdFilter = query.galleryId ? parseInt(String(query.galleryId), 10) : 0
    // Thread resolution filter: 'false' (default) = active only, 'true' = archive only
    const resolvedFilter = query.resolved !== undefined ? String(query.resolved) === 'true' : false

    const accessibleGalleryIds = await getAccessibleGalleryIds(user)
    if (accessibleGalleryIds !== null && accessibleGalleryIds.length === 0) {
      return []
    }

    // Threads the guest participates in
    const annotationIds = await getParticipatedAnnotationIds(user)
    if (annotationIds.length === 0) return []

    const rows: any[] = []
    for (const group of chunk(annotationIds)) {
      const conditions = [inArray(annotations.id, group.map(Number)), eq(annotations.isResolved, resolvedFilter)]
      if (galleryIdFilter > 0) {
        conditions.push(eq(annotations.galleryId, galleryIdFilter))
      }

      const batch = await db
        .select({
          id: annotations.id,
          galleryId: annotations.galleryId,
          galleryName: galleries.name,
          fileId: annotations.fileId,
          fileName: ocFilecache.name,
          threadUserId: annotations.userId,
          createdAt: annotations.createdAt,
        })
        .from(annotations)
        .leftJoin(galleries, eq(galleries.id, annotations.galleryId))
        .leftJoin(ocFilecache, eq(ocFilecache.fileid, annotations.fileId))
        .where(and(...conditions))

      rows.push(...batch)
    }

    const visible = filterByGalleryAccess(rows, accessibleGalleryIds)
    if (visible.length === 0) return []

    const visibleIds = visible.map((r) => Number(r.id))

    // Message counts + latest message per thread, plus the viewer's read state —
    // all in a small number of aggregate queries (no per-thread loops).
    const statsRows = await db.execute(
      sql`
        SELECT
          m.annotation_id AS annotation_id,
          COUNT(*)::integer AS message_count,
          MAX(m.created_at) AS last_message_at
        FROM bre_annotation_messages m
        WHERE m.annotation_id IN (${sql.join(visibleIds.map((id) => sql`${id}`), sql`, `)})
        GROUP BY m.annotation_id
      `
    )
    const statsMap = new Map<number, { count: number; lastMessageAt: Date }>()
    for (const r of (statsRows.rows as any[])) {
      statsMap.set(Number(r.annotation_id), {
        count: Number(r.message_count) || 0,
        lastMessageAt: r.last_message_at,
      })
    }

    const latestMsgRows = await db.execute(
      sql`
        SELECT DISTINCT ON (m.annotation_id)
          m.annotation_id AS annotation_id,
          m.id AS id,
          m.user_id AS user_id,
          ua.nextcloud_uid AS display_name,
          m.message AS message,
          m.created_at AS created_at
        FROM bre_annotation_messages m
        LEFT JOIN bre_user_accounts ua ON ua.id = m.user_id
        WHERE m.annotation_id IN (${sql.join(visibleIds.map((id) => sql`${id}`), sql`, `)})
        ORDER BY m.annotation_id, m.created_at DESC
      `
    )
    const latestMap = new Map<number, any>()
    for (const r of (latestMsgRows.rows as any[])) {
      latestMap.set(Number(r.annotation_id), r)
    }

    const readRows = await db
      .select({
        annotationId: annotationReads.annotationId,
        lastReadAt: annotationReads.lastReadAt,
      })
      .from(annotationReads)
      .where(and(eq(annotationReads.userId, user.id), inArray(annotationReads.annotationId, visibleIds)))
    const readMap = new Map<number, Date>(readRows.map((r) => [Number(r.annotationId), r.lastReadAt]))

    // Unread counts per thread (messages from others after my last read)
    const unreadRows = await db.execute(
      sql`
        SELECT m.annotation_id AS annotation_id, COUNT(*)::integer AS cnt
        FROM bre_annotation_messages m
        WHERE m.user_id <> ${user.id}
          AND m.annotation_id IN (${sql.join(visibleIds.map((id) => sql`${id}`), sql`, `)})
          AND m.created_at > COALESCE(
            (SELECT r.last_read_at FROM bre_annotation_reads r
               WHERE r.annotation_id = m.annotation_id AND r.user_id = ${user.id}),
            '1970-01-01'::timestamp
          )
        GROUP BY m.annotation_id
      `
    )
    const unreadMap = new Map<number, number>()
    for (const r of (unreadRows.rows as any[])) {
      unreadMap.set(Number(r.annotation_id), Number(r.cnt) || 0)
    }

    // Per-thread rows (one row per annotation thread the guest participates in)
    const threadRows = visible.map((row) => {
      const id = Number(row.id)
      const stats = statsMap.get(id)
      const latest = latestMap.get(id)
      const lastReadAt = readMap.get(id) || null
      const lastMessageAt = stats?.lastMessageAt || row.createdAt

      return {
        annotationId: id,
        galleryId: Number(row.galleryId),
        galleryName: row.galleryName || '',
        fileId: Number(row.fileId),
        fileName: row.fileName || 'Unknown',
        previewUrl: `/api/files/preview-proxy/${Number(row.fileId)}?x=96&y=96`,
        threadUserId: Number(row.threadUserId),
        messageCount: stats?.count || 0,
        lastMessageAt: lastMessageAt ? new Date(lastMessageAt).toISOString() : null,
        unreadCount: unreadMap.get(id) || 0,
        myLastReadAt: lastReadAt ? new Date(lastReadAt).toISOString() : null,
        latestMessage: latest
          ? {
              id: Number(latest.id),
              userId: Number(latest.user_id),
              displayName: latest.display_name || '',
              message: latest.message || '',
              createdAt: latest.created_at ? new Date(latest.created_at).toISOString() : null,
            }
          : null,
      }
    })

    // Aggregate threads into conversation rows.
    // Grouping key: (gallery, file, thread owner). Threads only split into
    // separate rows when they belong to a DIFFERENT gallery or are targeted
    // at a DIFFERENT admin/user — everything else on the same file in the
    // same gallery collapses into one row. The row's annotationId points at
    // the newest thread in the group (what the thread modal opens first);
    // the panel's picker then offers the sibling threads.
    const groups = new Map<string, any[]>()
    for (const row of threadRows) {
      const key = `${row.galleryId}-${row.fileId}-${row.threadUserId}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push(row)
    }

    const result = [...groups.values()].map((group) => {
      // Newest activity first within the group
      group.sort((a, b) => {
        const at = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0
        const bt = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0
        return bt - at
      })

      const newest = group[0]
      return {
        ...newest,
        annotationIds: group.map((g) => g.annotationId),
        threadCount: group.length,
        messageCount: group.reduce((sum, g) => sum + g.messageCount, 0),
        unreadCount: group.reduce((sum, g) => sum + g.unreadCount, 0),
      }
    })

    const filtered = unreadOnly ? result.filter((r) => r.unreadCount > 0) : result

    filtered.sort((a, b) => {
      const at = a.lastMessageAt ? new Date(a.lastMessageAt).getTime() : 0
      const bt = b.lastMessageAt ? new Date(b.lastMessageAt).getTime() : 0
      return bt - at
    })

    return filtered.slice(0, 200)
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[my-activity/messages] Error:', error)
    throw createError({ statusCode: 500, statusMessage: error.message || 'Failed to fetch messages' })
  }
})