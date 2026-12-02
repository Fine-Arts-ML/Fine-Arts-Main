// Get unified activity feed — ultra simple
// Three tiny queries, merge in JavaScript
// Company-scoped: guests only see their company's activity
import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user as { id: number; role: string; allowedGalleryIds?: number[] } | null
  if (!user) throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  if (user.role === 'guest') throw createError({ statusCode: 403, statusMessage: 'Guests cannot access' })

  const query = getQuery(event)
  const typeFilter = query.type ? String(query.type) : 'all'
  const statusFilter = query.status ? String(query.status) : 'all'
  const galleryId = query.galleryId ? parseInt(String(query.galleryId), 10) : 0
  const guestId = query.guestId ? parseInt(String(query.guestId), 10) : 0
  const search = query.search ? String(query.search).replace(/'/g, "''") : ''
  const hasAnnotationsParam = query.hasAnnotations

  let w = '1=1'
  if (galleryId > 0) w += ` AND g.id = ${galleryId}`
  if (guestId > 0) w += ` AND la.id = ${guestId}`
  if (search.length > 0) w += ` AND (g.name ILIKE '%${search}%' OR la.nextcloud_uid ILIKE '%${search}%')`

  // Fetch likes
  const likesRaw = await db.execute(sql.raw(`
    SELECT l.id, l.gallery_id, l.file_id, l.user_id, g.name AS gallery,
           fc.name AS filename, '/api/files/preview-proxy/' || l.file_id || '?x=64&y=64' AS thumb,
           la.nextcloud_uid, la.nextcloud_uid AS display, l.created_at
    FROM bre_likes l JOIN bre_galleries g ON l.gallery_id = g.id
    JOIN bre_user_accounts la ON l.user_id = la.id
    LEFT JOIN oc_filecache fc ON l.file_id = fc.fileid WHERE ${w} ORDER BY l.created_at DESC LIMIT 500
  `))

  // Fetch claims
  const claimsRaw = await db.execute(sql.raw(`
    SELECT c.id, c.gallery_id, c.file_id, c.user_id, g.name AS gallery,
           fc.name AS filename, '/api/files/preview-proxy/' || c.file_id || '?x=64&y=64' AS thumb,
           la.nextcloud_uid, la.nextcloud_uid AS display, c.status, c.created_at
    FROM bre_claims c JOIN bre_galleries g ON c.gallery_id = g.id
    JOIN bre_user_accounts la ON c.user_id = la.id
    LEFT JOIN oc_filecache fc ON c.file_id = fc.fileid WHERE ${w} ORDER BY c.created_at DESC LIMIT 500
  `))

  // Fetch annotations
  const annotRaw = await db.execute(sql.raw(`
    SELECT a.id, a.gallery_id, a.file_id, a.user_id, g.name AS gallery,
           fc.name AS filename, '/api/files/preview-proxy/' || a.file_id || '?x=64&y=64' AS thumb,
           la.nextcloud_uid, la.nextcloud_uid AS display, a.created_at
    FROM bre_annotations a JOIN bre_galleries g ON a.gallery_id = g.id
    JOIN bre_user_accounts la ON a.user_id = la.id
    LEFT JOIN oc_filecache fc ON a.file_id = fc.fileid WHERE ${w} ORDER BY a.created_at DESC LIMIT 500
  `))

  // Normalize to common shape
  const toRow = (r, types, claimStatuses) => ({
    id: r.id, galleryId: r.gallery_id, fileId: r.file_id, userId: r.user_id,
    galleryName: r.gallery, fileName: r.filename || '', previewUrl: r.thumb,
    userName: r.nextcloud_uid, displayName: r.display,
    types, claimStatuses, status: null, annotationsCount: 0, unansweredCount: 0,
    latestCreatedAt: r.created_at, createdAt: r.created_at
  })

  // Merge likes + claims by key
  const byKey = new Map()
  for (const r of likesRaw.rows) {
    const k = `${r.gallery_id}-${r.file_id}-${r.user_id}`
    if (!byKey.has(k)) byKey.set(k, toRow(r, ['like'], []))
  }
  for (const r of claimsRaw.rows) {
    const k = `${r.gallery_id}-${r.file_id}-${r.user_id}`
    if (!byKey.has(k)) byKey.set(k, toRow(r, ['claim'], [r.status]))
    else {
      const e = byKey.get(k)
      if (!e.types.includes('claim')) e.types.push('claim')
      if (r.status && !e.claimStatuses.includes(r.status)) e.claimStatuses.push(r.status)
    }
  }

  // Add annotations as separate rows
  let rows = [...byKey.values(), ...annotRaw.rows.map(r => toRow(r, ['annotation'], []))]

  // Filter
  if (typeFilter !== 'all') rows = rows.filter(r => r.types.includes(typeFilter))
  if (statusFilter !== 'all') rows = rows.filter(r => r.claimStatuses.includes(statusFilter))

  // Apply hasAnnotations filter
  if (hasAnnotationsParam !== undefined && hasAnnotationsParam !== null) {
    const hasAnnotations = hasAnnotationsParam === 'true' || hasAnnotationsParam === true
    // Collect unique (gallery_id, file_id) pairs that have annotations
    const annotationKeys = new Set(annotRaw.rows.map(r => `${r.gallery_id}-${r.file_id}`))
    if (hasAnnotations) {
      // Only show entries that have annotations
      rows = rows.filter(r => annotationKeys.has(`${r.galleryId}-${r.fileId}`))
    } else {
      // Only show entries that do NOT have annotations
      rows = rows.filter(r => !annotationKeys.has(`${r.galleryId}-${r.fileId}`))
    }
  }

  rows.sort((a, b) => new Date(b.latestCreatedAt) - new Date(a.latestCreatedAt))

  return rows.slice(0, 500)
})
