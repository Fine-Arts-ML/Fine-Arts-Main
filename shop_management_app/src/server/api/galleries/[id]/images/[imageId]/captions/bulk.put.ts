// PUT /api/galleries/[id]/images/[imageId]/captions/bulk
// Applies caption assignments for a gallery-image pair using DIFF semantics.
//
// Contract: `captionAssignments` describes the COMPLETE desired end state for this
// gallery image. Links the client omits are removed; links that already exist and are
// still listed are preserved (their row `id`, `created_at` and `created_by` are kept).
//
// Why diff instead of delete-all-then-insert:
//   - preserves row identity (id) and the audit trail (created_at / created_by)
//   - is atomic: a failed insert no longer leaves the deletes committed
//   - is idempotent and safe under any scoping model (only explicitly dropped links
//     are removed, so it can never wipe links belonging to another scope)
//
// Scope note: this endpoint only ever touches links whose `gallery_image_id` equals the
// requested image. File-level caption links (`gallery_image_id IS NULL`) are never
// read, modified or deleted here.

import { db } from '~/lib/db'
import { galleryImageCaptions, captions, galleryImages, galleries } from '~/lib/gallery-schema'
import { eq, and, inArray } from 'drizzle-orm'

interface CaptionAssignment {
  captionId: number
  isMain?: boolean
}

export default defineEventHandler(async (event) => {
  try {
    const user = event.context.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    if (user.role === 'guest') {
      throw createError({ statusCode: 403, statusMessage: 'Guests cannot modify captions' })
    }

    const galleryId = parseInt(getRouterParam(event, 'id') || '0', 10)
    const imageId = parseInt(getRouterParam(event, 'imageId') || '0', 10)

    if (!galleryId || !imageId) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid gallery or image ID' })
    }

    const body = await readBody(event)
    const { captionAssignments, confirmClear } = body || {}

    // --- Guard: an empty assignment list is only honoured when explicitly confirmed. ---
    // Protects against a client that failed to load existing captions silently wiping them.
    const isEmptyRequest = !Array.isArray(captionAssignments) || captionAssignments.length === 0
    if (isEmptyRequest) {
      // Check whether this image currently has any links, to give a meaningful error.
      const existing = await db.select({ captionId: galleryImageCaptions.captionId })
        .from(galleryImageCaptions)
        .where(eq(galleryImageCaptions.galleryImageId, imageId))

      if (existing.length > 0 && !confirmClear) {
        throw createError({
          statusCode: 400,
          statusMessage: 'captionAssignments is empty but this image already has captions. Send confirmClear: true to remove them.'
        })
      }
    }

    // Check gallery access
    const galleryResult = await db.select()
      .from(galleries)
      .where(eq(galleries.id, galleryId))
      .limit(1)

    if (!galleryResult[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Gallery not found' })
    }

    // Check if user owns the gallery or is admin
    if (user.role !== 'admin' && galleryResult[0].createdById !== user.id) {
      throw createError({ statusCode: 403, statusMessage: 'You do not have permission to modify this gallery' })
    }

    // Verify the image belongs to this gallery
    const imageCheck = await db.select()
      .from(galleryImages)
      .where(and(
        eq(galleryImages.id, imageId),
        eq(galleryImages.galleryId, galleryId)
      ))
      .limit(1)

    if (!imageCheck[0]) {
      throw createError({ statusCode: 404, statusMessage: 'Image not found in gallery' })
    }

    // --- Normalise the incoming assignments (dedupe, coerce isMain) ---
    const assignments: CaptionAssignment[] = []
    const seen = new Set<number>()
    if (Array.isArray(captionAssignments)) {
      for (const a of captionAssignments) {
        const captionId = Number(a?.captionId)
        if (!Number.isFinite(captionId) || captionId <= 0) continue
        if (seen.has(captionId)) continue
        seen.add(captionId)
        assignments.push({ captionId, isMain: a?.isMain === true })
      }
    }

    // At most one main caption per image: if several are flagged, the first wins.
    let desiredMainId: number | null = null
    for (const a of assignments) {
      if (a.isMain) { desiredMainId = a.captionId; break }
    }

    // Validate that every requested caption exists in the pool. Doing this up front
    // keeps foreign-key violations out of the transaction (friendlier 400 than 500).
    if (assignments.length > 0) {
      const requestedIds = assignments.map(a => a.captionId)
      const found = await db.select({ captionId: captions.captionId })
        .from(captions)
        .where(inArray(captions.captionId, requestedIds))

      const foundIds = new Set(found.map(f => f.captionId))
      const missing = requestedIds.filter(id => !foundIds.has(id))
      if (missing.length > 0) {
        throw createError({
          statusCode: 400,
          statusMessage: `Caption(s) not found in pool: ${missing.join(', ')}`
        })
      }
    }

    // --- Apply the diff atomically ---
    await db.transaction(async (tx) => {
      // 1. Current gallery-scoped links for this image
      const current = await tx.select({
        captionId: galleryImageCaptions.captionId,
        isMain: galleryImageCaptions.isMain,
      })
        .from(galleryImageCaptions)
        .where(eq(galleryImageCaptions.galleryImageId, imageId))

      const currentIds = new Set(current.map(c => c.captionId))
      const wantedIds = new Set(assignments.map(a => a.captionId))

      const toRemove = [...currentIds].filter(id => !wantedIds.has(id))
      const toAdd = [...wantedIds].filter(id => !currentIds.has(id))

      // 2. Remove only the links the client explicitly dropped
      if (toRemove.length > 0) {
        await tx.delete(galleryImageCaptions)
          .where(and(
            eq(galleryImageCaptions.galleryImageId, imageId),
            inArray(galleryImageCaptions.captionId, toRemove)
          ))
      }

      // 3. Insert only genuinely new links, preserving existing rows untouched
      if (toAdd.length > 0) {
        await tx.insert(galleryImageCaptions)
          .values(toAdd.map(captionId => ({
            galleryImageId: imageId,
            captionId,
            isMain: false,
            createdById: user.id,
          })))
          .onConflictDoNothing()
      }

      // 4. Sync is_main — only write rows whose value actually changes
      const finalRows = await tx.select({
        captionId: galleryImageCaptions.captionId,
        isMain: galleryImageCaptions.isMain,
      })
        .from(galleryImageCaptions)
        .where(eq(galleryImageCaptions.galleryImageId, imageId))

      for (const row of finalRows) {
        const shouldBeMain = row.captionId === desiredMainId
        if (row.isMain !== shouldBeMain) {
          await tx.update(galleryImageCaptions)
            .set({ isMain: shouldBeMain })
            .where(and(
              eq(galleryImageCaptions.galleryImageId, imageId),
              eq(galleryImageCaptions.captionId, row.captionId)
            ))
        }
      }
    })

    // Return updated captions (unchanged response shape)
    const updated = await db.select({
      id: galleryImageCaptions.id,
      galleryImageId: galleryImageCaptions.galleryImageId,
      captionId: galleryImageCaptions.captionId,
      caption: captions.caption,
      isMain: galleryImageCaptions.isMain,
      createdById: galleryImageCaptions.createdById,
      createdAt: galleryImageCaptions.createdAt,
    })
      .from(galleryImageCaptions)
      .innerJoin(captions, eq(galleryImageCaptions.captionId, captions.captionId))
      .where(eq(galleryImageCaptions.galleryImageId, imageId))

    return updated.map(u => ({
      id: u.id,
      galleryImageId: u.galleryImageId,
      captionId: u.captionId,
      caption: u.caption || '',
      isMain: u.isMain,
      createdById: u.createdById,
      createdAt: u.createdAt.toISOString(),
    }))
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[bulk-caption-update] Error:', error)
    throw createError({ statusCode: 500, statusMessage: 'Failed to update captions' })
  }
})
