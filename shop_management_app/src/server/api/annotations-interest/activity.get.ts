// Get unified activity feed — grouped by guest + image + gallery
// Likes, claims, and annotations from the same user on the same image are
// merged into a single row with aggregated types, claim statuses, and annotation counts.
// Company-scoped: guests only see their company's activity
// Security: all user-supplied values are bound as query parameters (no string interpolation).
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
  const search = query.search ? String(query.search) : ''
  const hasAnnotationsParam = query.hasAnnotations
  // Thread resolution filter: 'false' (default) = active only, 'true' = archive only
  const resolvedFilter = query.resolved !== undefined ? String(query.resolved) === 'true' : false

  // Build the WHERE clause with drizzle sql`` fragments so every value is
  // parameter-bound (no string interpolation of user input). Fragments compose
  // across the three queries below; each fragment carries its own param(s), so
  // drizzle can bind them in the correct order per query.
  const whereParts: ReturnType<typeof sql>[] = []
  if (galleryId > 0) whereParts.push(sql`g.id = ${galleryId}`)
  if (guestId > 0) whereParts.push(sql`la.id = ${guestId}`)
  if (search.length > 0) whereParts.push(sql`(g.name ILIKE ${`%${search}%`} OR la.nextcloud_uid ILIKE ${`%${search}%`})`)
  const whereClause = whereParts.length > 0
    ? sql.join(whereParts, sql` AND `)
    : sql.raw('1=1')

  // Fetch likes — skipped in archive mode (archive is annotations-only)
  const likesRaw = resolvedFilter
    ? { rows: [] as any[] }
    : await db.execute(sql`
      SELECT l.id, l.gallery_id, l.file_id, l.user_id, g.name AS gallery,
             fc.name AS filename, '/api/files/preview-proxy/' || l.file_id || '?x=64&y=64' AS thumb,
             la.nextcloud_uid, la.nextcloud_uid AS display, l.created_at
      FROM bre_likes l JOIN bre_galleries g ON l.gallery_id = g.id
      JOIN bre_user_accounts la ON l.user_id = la.id
      LEFT JOIN oc_filecache fc ON l.file_id = fc.fileid WHERE ${whereClause} ORDER BY l.created_at DESC LIMIT 500
    `)

  // Fetch claims — skipped in archive mode (archive is annotations-only)
  const claimsRaw = resolvedFilter
    ? { rows: [] as any[] }
    : await db.execute(sql`
      SELECT c.id AS claim_id, c.gallery_id, c.file_id, c.user_id, g.name AS gallery,
             fc.name AS filename, '/api/files/preview-proxy/' || c.file_id || '?x=64&y=64' AS thumb,
             la.nextcloud_uid, la.nextcloud_uid AS display, c.status, c.created_at
      FROM bre_claims c JOIN bre_galleries g ON c.gallery_id = g.id
      JOIN bre_user_accounts la ON c.user_id = la.id
      LEFT JOIN oc_filecache fc ON c.file_id = fc.fileid WHERE ${whereClause} ORDER BY c.created_at DESC LIMIT 500
    `)

  // Fetch annotations with per-thread message counts and read-state-based unanswered counts.
  // "Unanswered" = messages from OTHER users posted AFTER the viewer's last read of the thread
  // (same logic as the per-user hasUnanswered in the gallery annotations endpoint).
  const viewerId = user.id
  // viewerId comes from the server-side session (always numeric) and is bound
  // as a parameter — never string-interpolated into SQL.
  const annotRaw = await db.execute(sql`
    SELECT a.id, a.gallery_id, a.file_id, a.user_id, g.name AS gallery,
           fc.name AS filename, '/api/files/preview-proxy/' || a.file_id || '?x=64&y=64' AS thumb,
           la.nextcloud_uid, la.nextcloud_uid AS display, a.created_at,
           (SELECT COUNT(*) FROM bre_annotation_messages m WHERE m.annotation_id = a.id) AS msg_count,
           (SELECT MAX(m.created_at) FROM bre_annotation_messages m WHERE m.annotation_id = a.id) AS last_msg_at,
           (SELECT COUNT(*) FROM bre_annotation_messages m
              WHERE m.annotation_id = a.id
                AND m.user_id <> ${viewerId}
                AND m.created_at > COALESCE(
                  (SELECT r.last_read_at FROM bre_annotation_reads r
                     WHERE r.annotation_id = a.id AND r.user_id = ${viewerId}),
                  '1970-01-01'::timestamp)) AS unread_count
    FROM bre_annotations a JOIN bre_galleries g ON a.gallery_id = g.id
    JOIN bre_user_accounts la ON a.user_id = la.id
    LEFT JOIN oc_filecache fc ON a.file_id = fc.fileid
    WHERE ${whereClause} AND a.is_resolved = ${resolvedFilter}
    ORDER BY a.created_at DESC LIMIT 500
  `)

  // Resolve company names once per user involved in the activity feed —
  // a user can be assigned to multiple companies (comma-separated).
  const userIds = [...new Set([
    ...likesRaw.rows.map((r: any) => Number(r.user_id)),
    ...claimsRaw.rows.map((r: any) => Number(r.user_id)),
    ...annotRaw.rows.map((r: any) => Number(r.user_id)),
  ].filter(id => Number.isFinite(id)))]

  const companyByUser = new Map<number, string>()
  if (userIds.length > 0) {
    const companyRows = await db.execute(sql`
      SELECT uc.user_id, string_agg(c.name, ', ' ORDER BY c.name) AS company
      FROM bre_user_companies uc JOIN bre_companies c ON uc.company_id = c.id
      WHERE uc.user_id IN (${sql.join(userIds.map(id => sql`${id}`), sql`, `)})
      GROUP BY uc.user_id
    `)
    for (const r of companyRows.rows as any[]) {
      companyByUser.set(Number(r.user_id), r.company)
    }
  }

  // Normalize to common shape
  // NOTE on `id`: for claim rows the SELECT aliases the claim id as `claim_id`
  // (no bare `id` column), and for like rows it is the like id. The row `id` is
  // therefore only guaranteed to be an ANNOTATION id once at least one
  // annotation has been merged into the group — the post-merge normalization
  // loop below re-points `id` at the group's newest annotation id whenever the
  // group has annotations. The admin Reply action bootstraps the AnnotationPanel
  // from this id — if it were a claim/like id (or undefined), the panel's
  // bootstrap fetch would 404 and show a dead-end empty state instead of the
  // thread picker.
  interface ActivityRow {
    id: any; galleryId: any; fileId: any; userId: any;
    galleryName: string; fileName: string; previewUrl: string;
    userName: string; displayName: string; companyName: string | null;
    types: string[]; claimStatuses: string[]; status: string | null;
    annotationsCount: number; unansweredCount: number;
    annotationIds: number[]; claimIds: number[];
    latestCreatedAt: any; createdAt: any;
    /** Timestamp of the newest message across the group's threads (null if no messages) */
    lastAnnotationAt: any
  }
  const toRow = (r: any, types: string[], claimStatuses: string[]): ActivityRow => ({
    id: r.id, galleryId: r.gallery_id, fileId: r.file_id, userId: r.user_id,
    galleryName: r.gallery, fileName: r.filename || '', previewUrl: r.thumb,
    userName: r.nextcloud_uid, displayName: r.display,
    companyName: companyByUser.get(Number(r.user_id)) || null,
    types, claimStatuses, status: null, annotationsCount: 0, unansweredCount: 0,
    annotationIds: [] as number[],
    claimIds: [] as number[],
    latestCreatedAt: r.created_at, createdAt: r.created_at,
    lastAnnotationAt: null
  })

  // Merge likes + claims + annotations by key (gallery_id-file_id-user_id)
  const byKey = new Map<string, any>()

  for (const r of likesRaw.rows as any[]) {
    const k = `${r.gallery_id}-${r.file_id}-${r.user_id}`
    if (!byKey.has(k)) byKey.set(k, toRow(r, ['like'], []))
  }
  for (const r of claimsRaw.rows as any[]) {
    const k = `${r.gallery_id}-${r.file_id}-${r.user_id}`
    if (!byKey.has(k)) byKey.set(k, toRow(r, ['claim'], []))
    const e = byKey.get(k)
    if (!e.types.includes('claim')) e.types.push('claim')
    if (r.status && !e.claimStatuses.includes(r.status)) e.claimStatuses.push(r.status)
    // Collect claim ids so the admin dashboard can resolve claim status
    if (r.claim_id) e.claimIds.push(Number(r.claim_id))
  }
  // Merge annotations into the same group (create row if no like/claim exists)
  for (const r of annotRaw.rows as any[]) {
    const k = `${r.gallery_id}-${r.file_id}-${r.user_id}`
    if (!byKey.has(k)) byKey.set(k, toRow(r, ['annotation'], []))
    const e = byKey.get(k)
    if (!e.types.includes('annotation')) e.types.push('annotation')
    e.annotationsCount += 1
    e.annotationIds.push(Number(r.id))
    e.unansweredCount += Number(r.unread_count) || 0
    // Track the newest MESSAGE timestamp across the group's threads — the
    // client-side default sort orders by this ("latest annotation activity")
    if (r.last_msg_at && (!e.lastAnnotationAt || new Date(r.last_msg_at) > new Date(e.lastAnnotationAt))) {
      e.lastAnnotationAt = r.last_msg_at
    }
    // Keep the row id pointing at the most recent annotation for the Reply action
    if (new Date(r.created_at) > new Date(e.latestCreatedAt)) {
      e.latestCreatedAt = r.created_at
      e.id = r.id
    }
  }

  // Guarantee the row id is a valid ANNOTATION id whenever the group has
  // annotations. The merge loops above only overwrite `id` when an annotation
  // is newer than the like/claim that created the row — so a group whose claim
  // is newer than all its annotations (common: claim made after the last
  // discussion) kept `id` = claim id or undefined, and the admin Reply action
  // opened a dead-end empty panel instead of the thread picker. Annotation
  // rows are processed newest-first, so annotationIds[0] is always the group's
  // newest annotation — point the row id at it unconditionally.
  for (const e of byKey.values()) {
    if (e.annotationsCount > 0 && e.annotationIds.length > 0) {
      e.id = e.annotationIds[0]
    }
  }

  let rows = [...byKey.values()]

  // Filter
  if (typeFilter !== 'all') rows = rows.filter(r => r.types.includes(typeFilter))
  if (statusFilter !== 'all') rows = rows.filter(r => r.claimStatuses.includes(statusFilter))

  // Apply hasAnnotations filter
  if (hasAnnotationsParam !== undefined && hasAnnotationsParam !== null) {
    const hasAnnotations = hasAnnotationsParam === 'true' || hasAnnotationsParam === true
    if (hasAnnotations) {
      rows = rows.filter(r => r.annotationsCount > 0)
    } else {
      rows = rows.filter(r => r.annotationsCount === 0)
    }
  }

  rows.sort((a: ActivityRow, b: ActivityRow) => new Date(b.latestCreatedAt).getTime() - new Date(a.latestCreatedAt).getTime())

  return rows.slice(0, 500)
})
