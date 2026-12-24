// Get gallery details with images and access list
import { db } from '~/lib/db'
import { galleries, galleryImages, galleryAccess, galleryImageCaptions, captions } from '~/lib/gallery-schema'
import { ocFilecache } from '~/lib/nextcloud-schema'
import { ocAccounts } from '~/lib/auth-schema'
import { eq, and, asc, or, inArray, isNull, sql } from 'drizzle-orm'
import { Pool } from 'pg'
import { getDisplayNameFromData } from '~/server/utils/auth'
import { canOperateGalleries } from '~/server/utils/galleryOperator'

export default defineEventHandler(async (event) => {
  try {
    // Check authentication
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const id = getRouterParam(event, 'id')
    if (!id) {
      throw createError({ statusCode: 400, statusMessage: 'Gallery ID is required' })
    }

    const galleryId = parseInt(id, 10)

    // Get gallery
    const galleryResult = await db.select()
      .from(galleries)
      .where(eq(galleries.id, galleryId))
      .limit(1)

    if (!galleryResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Gallery not found' })
    }

    const gallery = galleryResult[0]

    // Check access.
    //
    // Guests need an explicit grant. Admins and users share the workspace and may
    // open ANY gallery — the old `createdById !== user.id` branch made every
    // admin-created gallery read-only for a `user`, which on this instance meant
    // all of them. See server/utils/galleryOperator.ts.
    if (user.role === 'guest') {
      const accessCheck = await db.select()
        .from(galleryAccess)
        .where(and(
          eq(galleryAccess.galleryId, galleryId),
          eq(galleryAccess.guestUserId, user.id)
        ))
        .limit(1)

      if (!accessCheck[0]) {
        throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
      }
    } else if (!canOperateGalleries(user as any)) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have access to this gallery' })
    }

    // Get images with file info from oc_filecache
    const imagesWithFiles = await db.select({
      id: galleryImages.id,
      galleryId: galleryImages.galleryId,
      fileId: galleryImages.fileId,
      displayOrder: galleryImages.displayOrder,
      addedById: galleryImages.addedById,
      addedAt: galleryImages.addedAt,
      fileName: ocFilecache.name,
      path: ocFilecache.path,
      previewUrl: ocFilecache.path,
    }).from(galleryImages)
      .leftJoin(ocFilecache, eq(galleryImages.fileId, ocFilecache.fileid))
      .where(eq(galleryImages.galleryId, galleryId))
      .orderBy(asc(galleryImages.displayOrder))

    // Build result array - captions fetched separately
    const imagesResult = imagesWithFiles.map(img => ({
      id: img.id,
      galleryId: img.galleryId,
      fileId: img.fileId,
      displayOrder: img.displayOrder,
      captions: [] as Array<{
        id: number
        captionId: number
        galleryImageId: number | null
        fileId: number | null
        caption: string
        provenance: string
        scope: 'gallery' | 'file'
        createdById: number
        createdAt: string
        isMain: boolean
      }>,
      addedById: img.addedById,
      addedAt: img.addedAt.toISOString(),
      fileName: img.fileName,
      path: img.path,
      previewUrl: img.path,
      description: null as string | null,
    }))

    // Fetch captions for every image in this gallery in ONE query, covering both scopes:
    //   scope 'gallery' — links scoped to a specific image of this gallery
    //   scope 'file'    — file-level links for the same file (AI defaults, pre-gallery edits)
    // Gallery-scoped captions take priority, then is_main, then caption_id, so index 0
    // is the caption the UI should display.
    if (imagesResult.length > 0) {
      const galleryImageIds = imagesResult.map(img => img.id)
      const galleryFileIds = imagesResult.map(img => img.fileId)

      const allCaptions = await db.select({
        id: galleryImageCaptions.id,
        captionId: captions.captionId,
        linkGalleryImageId: galleryImageCaptions.galleryImageId,
        fileId: galleryImageCaptions.fileId,
        caption: captions.caption,
        provenance: captions.provenance,
        createdById: galleryImageCaptions.createdById,
        createdAt: galleryImageCaptions.createdAt,
        isMain: galleryImageCaptions.isMain,
      })
        .from(galleryImageCaptions)
        .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
        .where(or(
          inArray(galleryImageCaptions.galleryImageId, galleryImageIds),
          and(
            isNull(galleryImageCaptions.galleryImageId),
            inArray(galleryImageCaptions.fileId, galleryFileIds)
          )
        ))

      // Attach captions to images
      for (const img of imagesResult) {
        img.captions = allCaptions
          .filter(c =>
            c.linkGalleryImageId === img.id ||
            (c.linkGalleryImageId === null && c.fileId === img.fileId)
          )
          .sort((a, b) => {
            const aIsFile = a.linkGalleryImageId === null
            const bIsFile = b.linkGalleryImageId === null
            if (aIsFile !== bIsFile) return aIsFile ? 1 : -1    // gallery first
            if (a.isMain !== b.isMain) return a.isMain ? -1 : 1 // main first
            return a.captionId - b.captionId
          })
          .map(c => ({
            id: c.id,
            captionId: c.captionId,
            galleryImageId: c.linkGalleryImageId,
            fileId: c.fileId,
            caption: c.caption,
            provenance: c.provenance,
            scope: (c.linkGalleryImageId === null ? 'file' : 'gallery') as 'gallery' | 'file',
            createdById: c.createdById,
            createdAt: c.createdAt.toISOString(),
            isMain: c.isMain,
          }))
      }
    }

    // Hybrid approach: Fetch descriptions for all files in this gallery in a single query
    if (imagesResult.length > 0) {
      const dbHost = process.env.DB_HOST || 'localhost'
      const dbPort = Number(process.env.DB_PORT) || 5432
      const dbName = process.env.DB_NAME || 'nextpsql'
      const dbUser = process.env.DB_USER || 'nextuser'
      const dbPassword = process.env.DB_PASSWORD || ''

      const pool = new Pool({
        host: dbHost,
        port: dbPort,
        database: dbName,
        user: dbUser,
        password: dbPassword,
      })

      try {
        // Build parameter placeholder string: $1, $2, $3, ...
        const placeholders = imagesResult.map((_, i) => `$${i + 1}`).join(', ')
        
        // Fetch descriptions for all files in this gallery in one query
        const descResult = await pool.query(
          `SELECT d.file_id, d.description
           FROM bre_descriptions d
           WHERE d.file_id IN (${placeholders})
           ORDER BY d.file_id, d.pinned DESC, d.created_at DESC`,
          imagesResult.map(img => img.fileId.toString())
        )

        // Create a map of fileId -> description (only pinned first, then latest)
        const descriptionMap = new Map<string, string>()
        for (const row of descResult.rows) {
          const fileId = row.file_id
          if (!descriptionMap.has(fileId)) {
            descriptionMap.set(fileId, row.description)
          }
        }

        // Attach descriptions to result
        for (const img of imagesResult) {
          img.description = descriptionMap.get(img.fileId.toString()) || null
        }
      } catch (descError: any) {
        console.error('[get-gallery] Warning: Failed to fetch descriptions:', descError.message)
        // Continue without descriptions - non-critical
      } finally {
        await pool.end()
      }
    }

    // Get access list with guest AND granter info.
    //
    // This is the list the Manage Access panel is seeded from, so it has to carry
    // grantedByName — the panel used to render `grantedByName || 'Admin'`, which meant
    // every row claimed "Admin" because this endpoint never resolved a granter at all.
    //
    // Correlated subqueries rather than a second join on oc_accounts: the query already
    // joins oc_accounts for the guest, and joining one table twice under different
    // aliases is exactly where Drizzle resolves an ambiguous column.
    const { userAccounts } = await import('~/lib/auth-schema')
    const accessList = await db.select({
      galleryId: galleryAccess.galleryId,
      guestUserId: galleryAccess.guestUserId,
      grantedById: galleryAccess.grantedById,
      grantedAt: galleryAccess.grantedAt,
      guestName: userAccounts.nextcloudUid,
      guestAccountData: ocAccounts.data,
      granterUid: sql<string | null>`(
        SELECT g.nextcloud_uid FROM ${userAccounts} g WHERE g.id = ${galleryAccess.grantedById}
      )`,
      granterAccountData: sql<string | null>`(
        SELECT a.data FROM ${ocAccounts} a
        INNER JOIN ${userAccounts} g ON g.nextcloud_uid = a.uid
        WHERE g.id = ${galleryAccess.grantedById}
      )`,
    }).from(galleryAccess)
      .leftJoin(userAccounts, eq(galleryAccess.guestUserId, userAccounts.id))
      .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
      .where(eq(galleryAccess.galleryId, galleryId))

    const access = accessList.map(a => {
      const displayName = a.guestAccountData ? getDisplayNameFromData(a.guestAccountData) : undefined
      return {
        galleryId: a.galleryId,
        guestUserId: a.guestUserId,
        grantedById: a.grantedById,
        grantedAt: a.grantedAt.toISOString(),
        guestName: a.guestName,
        guestDisplayname: displayName,
        // Display name first, uid as the fallback — matching how guests are rendered,
        // so the two identity columns are comparable.
        grantedByName: (a.granterAccountData
          ? getDisplayNameFromData(a.granterAccountData)
          : '') || a.granterUid || undefined,
      }
    })

    // Resolve the gallery maintainer's display name (the counterparty for
    // guest annotation threads — guests see "talking to <maintainer>")
    let maintainerName: string | null = null
    if (gallery.createdById) {
      const maintainerRows = await db.select({
        nextcloudUid: userAccounts.nextcloudUid,
        accountData: ocAccounts.data,
      }).from(userAccounts)
        .leftJoin(ocAccounts, eq(userAccounts.nextcloudUid, ocAccounts.uid))
        .where(eq(userAccounts.id, gallery.createdById))
        .limit(1)
      const m = maintainerRows[0]
      if (m) {
        maintainerName = (m.accountData ? getDisplayNameFromData(m.accountData) : undefined) || m.nextcloudUid || null
      }
    }

    return {
      id: gallery.id,
      name: gallery.name,
      description: gallery.description,
      createdById: gallery.createdById,
      maintainerName,
      updatedById: gallery.updatedById,
      isActive: gallery.isActive,
      createdAt: gallery.createdAt.toISOString(),
      updatedAt: gallery.updatedAt.toISOString(),
      images: imagesResult,
      access,
    }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[get-gallery] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch gallery',
    })
  }
})
