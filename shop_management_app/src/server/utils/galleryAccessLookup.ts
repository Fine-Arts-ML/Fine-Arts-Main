// Gallery-access lookup shared by the gallery directory and the guest-access matrix.
//
// WHY ONE HELPER
// Guest access is recorded in TWO places, and reading only one of them under-reports:
//
//   1. bre_gallery_access                    — explicit per-gallery grants. The Access
//                                              panel writes here, and only here.
//   2. bre_user_accounts.allowed_gallery_ids — a jsonb allow-list. No endpoint writes
//                                              it (it is legacy seed data), but every
//                                              guest-side access check HONOURS it —
//                                              see getAccessibleGalleryIds() in
//                                              guestScope.ts and the likes/claims/
//                                              annotations handlers.
//
// So a guest can reach a gallery the Access panel shows as "no guests". Anything that
// counts guests must union both sources, and must say WHICH source granted it, because
// only (1) is revocable from the Access panel.

import { db } from '~/lib/db'
import { galleryAccess, galleries } from '~/lib/gallery-schema'
import { userAccounts, ocAccounts } from '~/lib/auth-schema'
import { eq, inArray, or } from 'drizzle-orm'
import { getDisplayNameFromData } from '~/server/utils/auth'

/** Which of the two access sources granted a guest into a gallery. */
export type AccessSource = 'granted' | 'allow-list'

export interface GalleryGuestAccessRow {
  userId: number
  uid: string
  displayName: string
  isActive: boolean
  galleryCount: number
  /** Explicit bre_gallery_access grants — the ones the Access panel can revoke. */
  grantedCount: number
  /** Grants that exist only in allowed_gallery_ids. */
  allowListCount: number
  galleries: Array<{
    id: number
    name: string
    isActive: boolean
    source: AccessSource
    grantedAt: string | null
  }>
}

/**
 * Every guest's gallery access, restricted to the galleries the viewer may manage.
 *
 * Admins and users see ALL galleries: the gallery tooling is shared, so a `user`
 * must be able to see what an admin added and open a gallery they did not create.
 * Guests are not in this lookup at all — they have no gallery to manage.
 */
export async function buildGalleryGuestAccessRows(viewer: {
  id: number
  role: string
  allowedGalleryIds?: number[]
}): Promise<GalleryGuestAccessRow[]> {
  const visible = await getManageableGalleryIds(viewer)
  if (visible.length === 0) return []

  const byUser = new Map<number, GalleryGuestAccessRow>()

  // --- 1. Explicit grants (bre_gallery_access) --------------------------------
  // Names are resolved in SQL with the same oc_accounts.data join the per-gallery
  // access endpoint uses, so display names cannot drift between the two surfaces.
  const grantRows = await db
    .select({
      guestUserId: userAccounts.id,
      guestUid: userAccounts.nextcloudUid,
      guestActive: userAccounts.isActive,
      guestDisplayData: ocAccounts.data,
      galleryId: galleries.id,
      galleryName: galleries.name,
      galleryActive: galleries.isActive,
      grantedAt: galleryAccess.grantedAt,
    })
    .from(galleryAccess)
    .innerJoin(userAccounts, eq(galleryAccess.guestUserId, userAccounts.id))
    .innerJoin(galleries, eq(galleryAccess.galleryId, galleries.id))
    .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
    .where(inArray(galleryAccess.galleryId, visible))

  for (const row of grantRows) {
    const entry = ensureUser(byUser, row.guestUserId, row.guestUid, row.guestDisplayData, row.guestActive)
    entry.galleries.push({
      id: row.galleryId,
      name: row.galleryName,
      isActive: row.galleryActive,
      source: 'granted',
      grantedAt: row.grantedAt ? row.grantedAt.toISOString() : null,
    })
    entry.grantedCount += 1
  }

  // --- 2. Legacy jsonb allow-list ---------------------------------------------
  // Read the array and expand it in JavaScript rather than with
  // jsonb_array_elements(): the ids are stored as JSON STRINGS (e.g. ["1","2"]),
  // so a ::integer cast fails and needs `#>> '{}'` first. Expanding here keeps the
  // SQL trivial and lets the same Number() coercion the access checks use apply.
  const usersWithAllowList = await db
    .select({
      userId: userAccounts.id,
      uid: userAccounts.nextcloudUid,
      active: userAccounts.isActive,
      displayData: ocAccounts.data,
      allowedGalleryIds: userAccounts.allowedGalleryIds,
    })
    .from(userAccounts)
    .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
    .where(eq(userAccounts.isActive, true))

  for (const row of usersWithAllowList) {
    const raw = Array.isArray(row.allowedGalleryIds) ? row.allowedGalleryIds : []
    const ids = raw
      .map((v: unknown) => Number(typeof v === 'string' ? v.replace(/[^0-9-]/g, '') : v))
      .filter((n: number) => Number.isFinite(n))
      .filter((n: number) => visible.includes(n))

    for (const galleryId of ids) {
      // Never double-count: an explicit grant already covers this pair.
      const already = byUser.get(row.userId)?.galleries.some((g) => g.id === galleryId)
      if (already) continue

      const gallery = await db
        .select({ id: galleries.id, name: galleries.name, isActive: galleries.isActive })
        .from(galleries)
        .where(eq(galleries.id, galleryId))
        .limit(1)

      if (!gallery[0]) continue

      const entry = ensureUser(byUser, row.userId, row.uid, row.displayData, row.active)
      entry.galleries.push({
        id: gallery[0].id,
        name: gallery[0].name,
        isActive: gallery[0].isActive,
        source: 'allow-list',
        grantedAt: null,
      })
      entry.allowListCount += 1
    }
  }

  return [...byUser.values()]
    .map((row) => ({
      ...row,
      galleryCount: row.galleries.length,
      galleries: row.galleries.sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName) || a.uid.localeCompare(b.uid))
}

/**
 * The gallery ids a viewer may manage.
 *
 * ADMIN AND USER ARE THE SAME HERE, deliberately. The gallery tooling is a shared
 * workspace: an operator must be able to see what a colleague added and open a
 * gallery they did not create. Narrowing this to "yours + granted" is what made a
 * `user` see an empty list while an admin saw three galleries.
 *
 * Guests are excluded: they reach galleries through `getAccessibleGalleryIds()` in
 * `guestScope.ts`, which is a different question ("what may this guest SEE") and is
 * not widened by anything here.
 */
export async function getManageableGalleryIds(viewer: {
  id: number
  role: string
  allowedGalleryIds?: number[]
}): Promise<number[]> {
  if (viewer.role === 'admin' || viewer.role === 'user') {
    const rows = await db.select({ id: galleries.id }).from(galleries)
    return rows.map((r) => r.id)
  }

  // Guests: their explicit grants plus the legacy jsonb allow-list. Both are
  // honoured by every guest-side check, so counting one under-reports.
  const conditions = [eq(galleries.createdById, viewer.id)]
  const allowed = (viewer.allowedGalleryIds || []).map(Number)
  if (allowed.length > 0) conditions.push(inArray(galleries.id, allowed))

  const own = await db
    .select({ id: galleries.id })
    .from(galleries)
    .where(or(...conditions))

  const granted = await db
    .select({ galleryId: galleryAccess.galleryId })
    .from(galleryAccess)
    .where(eq(galleryAccess.guestUserId, viewer.id))

  return [...new Set([...own.map((r) => r.id), ...granted.map((r) => r.galleryId)])]
}

// --- helpers -------------------------------------------------------------------

function ensureUser(
  map: Map<number, GalleryGuestAccessRow>,
  userId: number,
  uid: string,
  accountData: string | null | undefined,
  isActive: boolean
): GalleryGuestAccessRow {
  let row = map.get(userId)
  if (!row) {
    row = {
      userId,
      uid,
      displayName: (accountData ? getDisplayNameFromData(accountData) : '') || uid,
      isActive,
      galleryCount: 0,
      grantedCount: 0,
      allowListCount: 0,
      galleries: [],
    }
    map.set(userId, row)
  }
  return row
}