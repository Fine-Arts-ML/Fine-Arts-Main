/**
 * DELETE /api/settings/rag-index/caption-link
 *
 * Sever ONE caption<->file connection from the Captions tab, then prune the caption
 * text if it has become orphaned.
 *
 * WHY THIS IS NOT THE GALLERY ENDPOINT
 * /api/galleries/[id]/images/[imageId]/captions/[captionId] deletes a gallery-scoped
 * link. This one addresses a link by its junction PRIMARY KEY, which works for both
 * scopes (file-level and gallery-level) and cannot accidentally widen the blast radius.
 *
 * DELETION RULE (as specified)
 *   1. Delete exactly the one link row identified by `linkId`. Other links that
 *      reference the same caption TEXT are untouched — a caption shared across many
 *      files or galleries must lose only the connection the user clicked.
 *   2. Afterwards, if the caption TEXT has no remaining links at all, delete it from
 *      bre_captions. Only a fully orphaned caption is removed; a caption still used
 *      anywhere stays in the pool.
 *
 * Both steps run in one transaction so a crash cannot leave an orphaned row behind.
 */

import { db } from '~/lib/db'
import { captions, galleryImageCaptions } from '~/lib/gallery-schema'
import { eq, sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  try {
    const user = (event as any).context?.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }
    if (user.role === 'guest') {
      throw createError({ statusCode: 403, statusMessage: 'Guests cannot delete captions' })
    }

    const body = await readBody(event)
    const linkId = parseInt(body?.linkId, 10)

    if (!linkId || Number.isNaN(linkId)) {
      throw createError({ statusCode: 400, statusMessage: 'A valid linkId is required' })
    }

    const result = await db.transaction(async (tx) => {
      // 1. Load the link we are about to remove. Done first so we know which caption
      //    text to consider pruning, and so a missing id returns 404 rather than a
      //    silent no-op.
      const linkRows = await tx
        .select({
          id: galleryImageCaptions.id,
          captionId: galleryImageCaptions.captionId,
          fileId: galleryImageCaptions.fileId,
          galleryImageId: galleryImageCaptions.galleryImageId,
        })
        .from(galleryImageCaptions)
        .where(eq(galleryImageCaptions.id, linkId))
        .limit(1)

      if (!linkRows[0]) {
        throw createError({ statusCode: 404, statusMessage: 'Caption link not found' })
      }

      const { captionId, fileId, galleryImageId } = linkRows[0]

      // 2. Delete ONLY this link. Filtering on the primary key guarantees sibling
      //    links sharing the same captionId survive.
      await tx
        .delete(galleryImageCaptions)
        .where(eq(galleryImageCaptions.id, linkId))

      // 3. Count what is left referencing this caption text.
      const remaining = await tx
        .select({ n: sql<number>`COUNT(*)::int` })
        .from(galleryImageCaptions)
        .where(eq(galleryImageCaptions.captionId, captionId))

      const remainingLinks = Number(remaining[0]?.n ?? 0)

      // 4. Prune the caption ONLY when nothing references it any more. This is what
      //    keeps a shared caption alive while removing genuinely unused text.
      let captionDeleted = false
      if (remainingLinks === 0) {
        const deleted = await tx
          .delete(captions)
          .where(eq(captions.captionId, captionId))
          .returning({ captionId: captions.captionId })
        captionDeleted = deleted.length > 0
      }

      return {
        captionDeleted,
        remainingLinks,
        captionId,
        fileId: fileId === null ? null : Number(fileId),
        scope: galleryImageId === null ? 'file' : 'gallery',
      }
    })

    return { success: true, ...result }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[caption-link.delete] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to remove caption link: ${error.message}`,
    })
  }
})