// Get unified activity feed across all accessible galleries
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

  const query = getQuery(event)
  const status = query.status ? String(query.status) : 'all'
  const type = query.type ? String(query.type) : 'all'
  const galleryId = query.galleryId ? parseInt(String(query.galleryId), 10) : 0
  const guestId = query.guestId ? parseInt(String(query.guestId), 10) : 0
  const hasAnnotations = query.hasAnnotations !== undefined && query.hasAnnotations !== null
    ? String(query.hasAnnotations) === 'true'
    : null
  const unansweredOnly = query.unansweredOnly === true || query.unansweredOnly === 'true'
  const search = query.search ? String(query.search).replace(/'/g, "''") : ''

  // Build WHERE clause for gallery filter
  let galleryWhere = '1=1'
  if (galleryId > 0) {
    galleryWhere += ` AND g.id = ${galleryId}`
  }

  // Build WHERE clause for guest filter
  let guestWhere = ''
  if (guestId > 0) {
    guestWhere = ` AND la.user_id = ${guestId}`
  }

  // Build WHERE clause for search
  let searchWhere = ''
  if (search.length > 0) {
    searchWhere = ` AND (g.name ILIKE '%${search}%' OR la.nextcloud_uid ILIKE '%${search}%')`
  }

  // Build type filter
  let typeFilter = 'TRUE'
  if (type !== 'all') {
    typeFilter = `activity.type = '${type}'`
  }

  // Build status filter
  let statusFilter = 'TRUE'
  if (status !== 'all' && status !== '') {
    statusFilter = `activity.status = '${status}'`
  }

  // Build annotations filter
  let annotationsFilter = 'TRUE'
  if (hasAnnotations === true) {
    annotationsFilter = 'activity.annotations_count > 0'
  } else if (hasAnnotations === false) {
    annotationsFilter = 'activity.annotations_count = 0 OR activity.annotations_count IS NULL'
  }

  // Build unanswered filter
  let unansweredFilter = 'TRUE'
  if (unansweredOnly) {
    unansweredFilter = 'activity.unanswered_count > 0'
  }

  const rows = await db.execute(sql.raw(`
    SELECT * FROM (
      -- Likes
      SELECT
        l.id::integer AS id,
        'like'::text AS type,
        l.gallery_id AS "galleryId",
        g.name AS "galleryName",
        l.file_id AS "fileId",
        fc.name AS "fileName",
        COALESCE(
          '/api/files/preview-proxy/' || l.file_id || '?x=64&y=64',
          ''
        ) AS "previewUrl",
        la.id AS "userId",
        la.nextcloud_uid AS "userName",
        la.nextcloud_uid AS "displayName",
        NULL::text AS status,
        COALESCE(ann.ann_count, 0)::integer AS "annotationsCount",
        COALESCE(unann.unann_count, 0)::integer AS "unansweredCount",
        l.created_at AS "createdAt"
      FROM bre_likes l
      JOIN bre_galleries g ON l.gallery_id = g.id
      JOIN bre_user_accounts la ON l.user_id = la.id
      LEFT JOIN oc_filecache fc ON l.file_id = fc.fileid
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS ann_count
        FROM bre_annotations a
        WHERE a.gallery_id = l.gallery_id AND a.file_id = l.file_id
      ) ann ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS unann_count
        FROM bre_annotations a
        JOIN bre_annotation_messages m ON m.annotation_id = a.id
        WHERE a.gallery_id = l.gallery_id AND a.file_id = l.file_id
          AND m.user_id != a.user_id
          AND NOT EXISTS (
            SELECT 1 FROM bre_annotation_messages m2
            WHERE m2.annotation_id = a.id AND m2.user_id = la.id AND m2.created_at > a.created_at
          )
      ) unann ON TRUE
      WHERE ${galleryWhere} ${guestWhere} ${searchWhere}

      UNION ALL

      -- Claims
      SELECT
        c.id::integer AS id,
        'claim'::text AS type,
        c.gallery_id AS "galleryId",
        g.name AS "galleryName",
        c.file_id AS "fileId",
        fc.name AS "fileName",
        COALESCE(
          '/api/files/preview-proxy/' || c.file_id || '?x=64&y=64',
          ''
        ) AS "previewUrl",
        la.id AS "userId",
        la.nextcloud_uid AS "userName",
        la.nextcloud_uid AS "displayName",
        c.status::text AS status,
        COALESCE(ann.ann_count, 0)::integer AS "annotationsCount",
        COALESCE(unann.unann_count, 0)::integer AS "unansweredCount",
        c.created_at AS "createdAt"
      FROM bre_claims c
      JOIN bre_galleries g ON c.gallery_id = g.id
      JOIN bre_user_accounts la ON c.user_id = la.id
      LEFT JOIN oc_filecache fc ON c.file_id = fc.fileid
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS ann_count
        FROM bre_annotations a
        WHERE a.gallery_id = c.gallery_id AND a.file_id = c.file_id
      ) ann ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS unann_count
        FROM bre_annotations a
        JOIN bre_annotation_messages m ON m.annotation_id = a.id
        WHERE a.gallery_id = c.gallery_id AND a.file_id = c.file_id
          AND m.user_id != a.user_id
          AND NOT EXISTS (
            SELECT 1 FROM bre_annotation_messages m2
            WHERE m2.annotation_id = a.id AND m2.user_id = la.id AND m2.created_at > a.created_at
          )
      ) unann ON TRUE
      WHERE ${galleryWhere} ${guestWhere} ${searchWhere}

      UNION ALL

      -- Annotations
      SELECT
        a.id::integer AS id,
        'annotation'::text AS type,
        a.gallery_id AS "galleryId",
        g.name AS "galleryName",
        a.file_id AS "fileId",
        fc.name AS "fileName",
        COALESCE(
          '/api/files/preview-proxy/' || a.file_id || '?x=64&y=64',
          ''
        ) AS "previewUrl",
        la.id AS "userId",
        la.nextcloud_uid AS "userName",
        la.nextcloud_uid AS "displayName",
        NULL::text AS status,
        1::integer AS "annotationsCount",
        COALESCE(unann.unann_count, 0)::integer AS "unansweredCount",
        a.created_at AS "createdAt"
      FROM bre_annotations a
      JOIN bre_galleries g ON a.gallery_id = g.id
      JOIN bre_user_accounts la ON a.user_id = la.id
      LEFT JOIN oc_filecache fc ON a.file_id = fc.fileid
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS unann_count
        FROM bre_annotation_messages m
        WHERE m.annotation_id = a.id
          AND m.user_id != a.user_id
          AND NOT EXISTS (
            SELECT 1 FROM bre_annotation_messages m2
            WHERE m2.annotation_id = a.id AND m2.user_id = la.id AND m2.created_at > a.created_at
          )
      ) unann ON TRUE
      WHERE ${galleryWhere} ${guestWhere} ${searchWhere}
    ) activity
    WHERE ${typeFilter} AND ${statusFilter} AND ${annotationsFilter} AND ${unansweredFilter}
    ORDER BY activity."createdAt" DESC
    LIMIT 500
  `))

  console.log('[annotations-interest/activity] Raw SQL result count:', rows.rows.length)
  if (rows.rows.length > 0) {
    console.log('[annotations-interest/activity] Sample row:', JSON.stringify(rows.rows[0], null, 2))
  }

  return rows.rows
})
