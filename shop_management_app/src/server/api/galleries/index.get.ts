// List galleries.
//
// Operators (admin + user) share ONE workspace and see every gallery. Guests see
// only the galleries they have been granted — a different question, answered by
// the join on bre_gallery_access below.
import { db } from '~/lib/db'
import { galleries, galleryAccess, galleryImages } from '~/lib/gallery-schema'
import { userAccounts } from '~/lib/auth-schema'
import { eq, and, asc, or, exists, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    // Check authentication
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    // Fetch galleries based on role.
    //
    // ADMIN AND USER SHARE ONE BRANCH, deliberately. The gallery tooling is a
    // shared workspace, so a `user` must see every gallery an admin can see —
    // otherwise they cannot see what a colleague added, and the list looked empty
    // while the admin beside them saw three galleries.
    //
    // The old `user` branch filtered to "created by me OR granted to me", which is
    // the GUEST question ("what may this person see") applied to an operator. It is
    // the reason a `user` saw nothing: every gallery here was created by an admin.
    let galleryList: any[]

    if (user.role === 'admin' || user.role === 'user') {
      // Operators see ALL galleries, including inactive ones — a shared workspace
      // where one operator deactivates a gallery must not make it vanish for the
      // other, or they would have no way to reactivate it.
      galleryList = await db.select({
        id: galleries.id,
        name: galleries.name,
        description: galleries.description,
        createdById: galleries.createdById,
        updatedById: galleries.updatedById,
        isActive: galleries.isActive,
        createdAt: galleries.createdAt,
        updatedAt: galleries.updatedAt,
      }).from(galleries)
        .orderBy(asc(galleries.createdAt))
    } else {
      galleryList = await db.select({
        id: galleries.id,
        name: galleries.name,
        description: galleries.description,
        createdById: galleries.createdById,
        updatedById: galleries.updatedById,
        isActive: galleries.isActive,
        createdAt: galleries.createdAt,
        updatedAt: galleries.updatedAt,
      }).from(galleries)
        .innerJoin(galleryAccess, eq(galleries.id, galleryAccess.galleryId))
        .where(and(
          eq(galleries.isActive, true),
          eq(galleryAccess.guestUserId, user.id)
        ))
        .orderBy(asc(galleries.name))
    }

    // Fetch image counts for all galleries in one query
    const imageCountsResult = await db.select({
      galleryId: galleryImages.galleryId,
      count: sql<number>`COUNT(*)`.mapWith(Number),
    }).from(galleryImages)
      .groupBy(galleryImages.galleryId)

    // Build a map of galleryId -> count
    const imageCountMap = new Map<number, number>()
    for (const row of imageCountsResult) {
      imageCountMap.set(row.galleryId, row.count)
    }

    // Fetch guest counts per gallery, so the list can show AT A GLANCE which
    // galleries have guests and how many. Guests are searchable/filterable by
    // gallery name below; this count is what makes that pairing legible.
    const guestCountsResult = await db.select({
      galleryId: galleryAccess.galleryId,
      guestCount: sql<number>`COUNT(DISTINCT ${galleryAccess.guestUserId})`.mapWith(Number),
    }).from(galleryAccess)
      .groupBy(galleryAccess.galleryId)

    const guestCountMap = new Map<number, number>()
    for (const row of guestCountsResult) {
      guestCountMap.set(row.galleryId, row.guestCount)
    }

    // Combine galleries with their image and guest counts
    return galleryList.map(g => ({
      id: g.id,
      name: g.name,
      description: g.description,
      createdById: g.createdById,
      updatedById: g.updatedById,
      isActive: g.isActive,
      createdAt: g.createdAt.toISOString(),
      updatedAt: g.updatedAt.toISOString(),
      imageCount: imageCountMap.get(g.id) ?? 0,
      guestCount: guestCountMap.get(g.id) ?? 0,
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[list-galleries] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch galleries',
    })
  }
})
