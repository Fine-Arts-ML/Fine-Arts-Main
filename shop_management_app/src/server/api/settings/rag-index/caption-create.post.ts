/**
 * Create Caption API
 *
 * Adds a hand-written caption to a file from the Captions tab's detail modal.
 *
 * Unlike descriptions (which live in their own bre_descriptions table), a caption is
 * TWO writes: the TEXT goes into the shared pool (bre_captions) and a LINK connects
 * it to the file (bre_gallery_image_captions). Both happen in one transaction.
 *
 * The pool row is REUSED when the text already exists, because bre_captions.caption is
 * UNIQUE and holds a dedupe dictionary rather than one row per file. Reusing it keeps
 * the ×N usage counters meaningful instead of fragmenting identical captions.
 *
 * provenance is 'manual': the user typed it. AI-generated captions are written by the
 * generator pipeline with provenance 'ai'.
 */

import { db } from '~/lib/db'
import { captions, galleryImageCaptions } from '~/lib/gallery-schema'
import { eq, and, sql } from 'drizzle-orm'

/** Mirrors the generator's normalisation so hand-typed and generated text stay comparable. */
function normaliseCaption(raw: string): string {
  return (raw || '')
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export default defineEventHandler(async (event) => {
  try {
    const user = (event as any).context?.user
    if (!user) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }
    if (user.role === 'guest') {
      throw createError({ statusCode: 403, statusMessage: 'Guests cannot create captions' })
    }

    const body = await readBody(event)
    const fileId = (body?.file_id ?? '').toString().trim()
    const captionText = normaliseCaption((body?.caption || '').toString())

    if (!fileId) {
      throw createError({ statusCode: 400, statusMessage: 'A file_id is required' })
    }
    // Shorter floor than descriptions: a caption is a title, not a paragraph.
    if (captionText.length < 3) {
      throw createError({ statusCode: 400, statusMessage: 'Caption must be at least 3 characters long' })
    }
    if (captionText.length > 255) {
      throw createError({ statusCode: 400, statusMessage: 'Caption must be 255 characters or fewer' })
    }

    const result = await db.transaction(async (tx) => {
      // 1. Resolve the pool row. INSERT ... ON CONFLICT keeps this atomic against a
      //    concurrent insert of the same text.
      const poolRows = await tx
        .insert(captions)
        .values({ caption: captionText, createdById: user.id, provenance: 'manual' })
        .onConflictDoNothing({ target: captions.caption })
        .returning({ captionId: captions.captionId, provenance: captions.provenance })

      const captionId = poolRows[0]?.captionId
        ?? (await tx
            .select({ captionId: captions.captionId })
            .from(captions)
            .where(eq(captions.caption, captionText))
            .limit(1))[0]?.captionId

      if (!captionId) {
        throw createError({ statusCode: 500, statusMessage: 'Could not resolve caption pool row' })
      }

      // 2. Link it to the file at FILE scope (gallery_image_id NULL), the same scope
      //    the generator uses. This is what makes the caption appear for the file
      //    regardless of gallery membership.
      await tx
        .insert(galleryImageCaptions)
        .values({
          galleryImageId: null,
          fileId: Number(fileId),
          captionId,
          isMain: false,
          createdById: user.id,
        })
        .onConflictDoNothing()

      // 3. Return the link plus the new usage count, so the client can update the
      //    ×N badge without refetching.
      const usage = await tx
        .select({ n: sql<number>`COUNT(*)::int` })
        .from(galleryImageCaptions)
        .where(and(
          eq(galleryImageCaptions.captionId, captionId),
        ))

      const link = await tx
        .select({ id: galleryImageCaptions.id })
        .from(galleryImageCaptions)
        .where(and(
          eq(galleryImageCaptions.captionId, captionId),
          eq(galleryImageCaptions.fileId, Number(fileId)),
        ))
        .limit(1)

      return {
        caption: {
          captionId,
          caption: captionText,
          provenance: 'manual' as const,
          createdAt: new Date().toISOString(),
          linkId: Number(link[0]?.id ?? 0),
          scope: 'file' as const,
          galleryImageId: null,
          usageCount: Number(usage[0]?.n ?? 1),
        },
      }
    })

    return { success: true, ...result }
  } catch (error: any) {
    if (error.statusCode) throw error
    console.error('[caption-create] Error:', error)
    throw createError({
      statusCode: 500,
      statusMessage: `Failed to create caption: ${error.message}`,
    })
  }
})