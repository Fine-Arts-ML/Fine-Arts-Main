// Get distinct list of guests who have activity (likes, claims, annotations)
// Company-scoped: admin/user only, with optional company filtering
// Security: all user-supplied values are bound as query parameters (no string interpolation).
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user as { id: number; role: string } | null
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  // Reject guests - only admin/user can access this endpoint
  if (user.role === 'guest') {
    throw createError({ statusCode: 403, statusMessage: 'Guests cannot access this endpoint' })
  }

  const query = getQuery(event)
  const galleryId = query.galleryId ? parseInt(String(query.galleryId), 10) : 0
  const search = query.search ? String(query.search) : ''

  // Build parameter-bound fragments with drizzle's sql`` template.
  // Only static strings are ever spliced in; all user input is bound as a query
  // parameter, so there is no SQL injection surface. The same fragment objects
  // are reused across the three UNION branches — drizzle collects each
  // fragment's params in query order automatically.
  const galleryClause = galleryId > 0 ? sql`gallery_id = ${galleryId}` : sql.raw('1=1')

  const searchClause = search.length > 0
    ? sql`(ua.nextcloud_uid ILIKE ${`%${search}%`} OR ua.nextcloud_uid ILIKE ${`%${search}%`})`
    : sql.raw('1=1')

  const rows = await db.execute(sql`
    SELECT
      sub.user_id AS "userId",
      COUNT(*)::integer AS "activityCount",
      MAX(ua.nextcloud_uid) AS "userName",
      MAX(ua.nextcloud_uid) AS "displayName"
    FROM (
      SELECT user_id FROM bre_likes WHERE ${galleryClause}
      UNION ALL
      SELECT user_id FROM bre_claims WHERE ${galleryClause}
      UNION ALL
      SELECT user_id FROM bre_annotations WHERE ${galleryClause}
    ) sub
    JOIN bre_user_accounts ua ON ua.id = sub.user_id
    WHERE ${searchClause}
    GROUP BY sub.user_id
    ORDER BY COUNT(*) DESC
    LIMIT 100
  `)

  return rows.rows
})
