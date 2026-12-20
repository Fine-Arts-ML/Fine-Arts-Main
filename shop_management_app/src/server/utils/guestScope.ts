// Shared guest-scope helpers for the "My Activity" guest dashboard endpoints.
//
// Guests may only ever see data belonging to:
//   - galleries they have access to (bre_user_accounts.allowed_gallery_ids
//     UNION bre_gallery_access rows for the guest), and
//   - their OWN likes / claims / annotation threads.
//
// These helpers exist so the individual /api/my-activity/* endpoints don't
// duplicate the access-check SQL. All queries use the parameterised Drizzle
// query builder / sql template (no sql.raw string interpolation).

import { db } from '~/lib/db'
import { galleryAccess } from '~/lib/gallery-schema'
import { annotations, annotationMessages } from '~/lib/annotations-schema'
import { eq, inArray, sql, unionAll } from 'drizzle-orm'

export interface Viewer {
  id: number
  role: string
  allowedGalleryIds?: number[]
}

/**
 * Return the gallery ids the given viewer may access, or null when the viewer
 * has access to ALL galleries (admins/users). An empty array means "no access".
 */
export async function getAccessibleGalleryIds(viewer: Viewer): Promise<number[] | null> {
  if (viewer.role === 'admin' || viewer.role === 'user') {
    return null // unrestricted
  }

  const allowed = new Set<number>((viewer.allowedGalleryIds || []).map(Number))

  const accessRows = await db
    .select({ galleryId: galleryAccess.galleryId })
    .from(galleryAccess)
    .where(eq(galleryAccess.guestUserId, viewer.id))

  for (const row of accessRows) {
    allowed.add(Number(row.galleryId))
  }

  return [...allowed]
}

/**
 * Restrict a list of rows that carry a `galleryId` to the galleries the viewer
 * may access. Returns an empty array when the viewer has no gallery access.
 */
export function filterByGalleryAccess<T extends { galleryId: number | null }>(
  rows: T[],
  accessibleGalleryIds: number[] | null
): T[] {
  if (accessibleGalleryIds === null) return rows
  const allowed = new Set(accessibleGalleryIds.map(Number))
  return rows.filter((r) => allowed.has(Number(r.galleryId)))
}

/**
 * The set of annotation ids the viewer participates in: threads they started
 * OR threads in which they posted at least one message.
 */
export async function getParticipatedAnnotationIds(viewer: Viewer): Promise<number[]> {
  const started = await db
    .select({ id: annotations.id })
    .from(annotations)
    .where(eq(annotations.userId, viewer.id))

  const posted = await db
    .selectDistinct({ annotationId: annotationMessages.annotationId })
    .from(annotationMessages)
    .where(eq(annotationMessages.userId, viewer.id))

  const ids = new Set<number>()
  for (const row of started) ids.add(Number(row.id))
  for (const row of posted) ids.add(Number(row.annotationId))

  return [...ids]
}

/**
 * Total unread message count across the given threads for the viewer.
 * Unread = messages from OTHER users posted after the viewer's last read
 * (same semantics as the admin dashboard and the gallery thread list).
 */
export async function computeTotalUnread(
  viewerId: number,
  annotationIds: number[]
): Promise<number> {
  if (annotationIds.length === 0) return 0

  const rows = await db.execute(
    sql`
      SELECT COUNT(*)::integer AS cnt
      FROM bre_annotation_messages m
      WHERE m.user_id <> ${viewerId}
        AND m.annotation_id IN (${sql.join(
          annotationIds.map((id) => sql`${id}`),
          sql`, `
        )})
        AND m.created_at > COALESCE(
          (SELECT r.last_read_at FROM bre_annotation_reads r
             WHERE r.annotation_id = m.annotation_id AND r.user_id = ${viewerId}),
          '1970-01-01'::timestamp
        )
    `
  )

  return Number((rows.rows as any[])?.[0]?.cnt) || 0
}

/** Chunk helper used to keep IN(...) clauses bounded. */
export function chunk<T>(items: T[], size = 500): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }
  return out
}

export { inArray, unionAll, sql }