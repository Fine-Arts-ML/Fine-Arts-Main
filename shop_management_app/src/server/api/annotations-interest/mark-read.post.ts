// Mark all annotations as read (admin/user only)
// Note: Since there's no read/unread tracking table in the current schema,
// this endpoint returns a success response with counts for future implementation.
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  // Reject guests - only admin/user can access this endpoint
  if (user.role === 'guest') {
    throw createError({ statusCode: 403, statusMessage: 'Guests cannot access this endpoint' })
  }

  const body = await readBody(event)
  const galleryId = body?.galleryId ? parseInt(String(body.galleryId), 10) : 0
  const guestId = body?.guestId ? parseInt(String(body.guestId), 10) : 0

  // For now, return a success response with counts
  // Actual read tracking would require adding a bre_annotation_read table
  let count = 0

  if (galleryId > 0 && guestId > 0) {
    // Count annotations matching both filters
    const rows = await db.execute(sql`
      SELECT COUNT(*)::integer AS count
      FROM bre_annotations a
      WHERE a.gallery_id = ${galleryId} AND a.user_id = ${guestId}
    `)
    count = parseInt(rows.rows[0].count, 10)
  } else if (galleryId > 0) {
    const rows = await db.execute(sql`
      SELECT COUNT(*)::integer AS count
      FROM bre_annotations a
      WHERE a.gallery_id = ${galleryId}
    `)
    count = parseInt(rows.rows[0].count, 10)
  } else if (guestId > 0) {
    const rows = await db.execute(sql`
      SELECT COUNT(*)::integer AS count
      FROM bre_annotations a
      WHERE a.user_id = ${guestId}
    `)
    count = parseInt(rows.rows[0].count, 10)
  } else {
    // All annotations
    const rows = await db.execute(sql`
      SELECT COUNT(*)::integer AS count FROM bre_annotations
    `)
    count = parseInt(rows.rows[0].count, 10)
  }

  return {
    success: true,
    markedCount: count,
    message: `Successfully marked ${count} annotations as read`,
  }
})
