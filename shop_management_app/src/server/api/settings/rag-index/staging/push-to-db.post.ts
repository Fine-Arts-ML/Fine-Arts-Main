/**
 * Push Staged Data to Production API
 * Moves staged tags, descriptions and captions to production tables.
 * Uses session-based isolation (session_id = userId from nuxt-auth-utils session).
 *
 * For tags: Inserts/updates in oc_systemtag and oc_systemtag_object_mapping.
 * For descriptions: Inserts into bre_descriptions with max 3 per file enforcement via trigger.
 * For captions: Inserts into bre_captions (provenance 'ai') and creates a FILE-LEVEL
 *   caption link (gallery_image_id IS NULL, file_id set) so the caption acts as a
 *   default everywhere the file appears — including files not in any gallery yet.
 * After successful push, clears staged data for pushed files.
 *
 * All operations are wrapped in a transaction for atomicity.
 */
import { eq, and, inArray, sql } from 'drizzle-orm'
import { breTagsStaging, breTagMapStaging, breDescriptionsStaging, breCaptionsStaging, breDescriptions, ocSystemtag, ocSystemtagObjectMapping } from '~/lib/nextcloud-schema'
import { captions as captionsPool, galleryImageCaptions } from '~/lib/gallery-schema'
import { getDb } from '~/lib/db'

export default defineEventHandler(async (event: any) => {
  // Authenticate user
  const session = await getUserSession(event)
  if (!session?.user?.id) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const sessionId = String(session.user.id)
  const db = getDb()

  // Read request body
  const body = await readBody(event)
  const { file_ids, type }: {
    file_ids?: string[]  // If empty/null, push all staged files
    type: 'tags' | 'descriptions' | 'captions' | 'both' | 'all'
  } = body || {}

  const VALID_TYPES = ['tags', 'descriptions', 'captions', 'both', 'all']
  if (!type || !VALID_TYPES.includes(type)) {
    throw createError({ statusCode: 400, statusMessage: `type must be one of: ${VALID_TYPES.join(', ')}` })
  }

  const wantsTags = type === 'tags' || type === 'both' || type === 'all'
  const wantsDescriptions = type === 'descriptions' || type === 'both' || type === 'all'
  const wantsCaptions = type === 'captions' || type === 'all'

  // Get all unique file_ids from staging for this session
  const allMappings = await db.select({ fileId: breTagMapStaging.fileId })
    .from(breTagMapStaging)
    .where(eq(breTagMapStaging.sessionId, sessionId))

  const allDescs = await db.select({ fileId: breDescriptionsStaging.fileId })
    .from(breDescriptionsStaging)
    .where(eq(breDescriptionsStaging.sessionId, sessionId))

  const allCaptions = await db.select({ fileId: breCaptionsStaging.fileId })
    .from(breCaptionsStaging)
    .where(eq(breCaptionsStaging.sessionId, sessionId))

  const allFileIdsSet = new Set<string>()
  for (const m of allMappings) {
    if (wantsTags) allFileIdsSet.add(m.fileId)
  }
  for (const d of allDescs) {
    if (wantsDescriptions) allFileIdsSet.add(d.fileId)
  }
  for (const c of allCaptions) {
    if (wantsCaptions) allFileIdsSet.add(c.fileId)
  }

  let targetFileIds = Array.from(allFileIdsSet)

  // Filter to specific file_ids if provided
  if (file_ids && file_ids.length > 0) {
    targetFileIds = targetFileIds.filter(f => file_ids.includes(f))
  }

  // Wrap all operations in a transaction for atomicity
  const results = {
    tagsPushed: 0,
    descriptionsPushed: 0,
    captionsPushed: 0,
    captionsSkipped: [] as Array<{ fileId: string; reason: string }>,
    errors: [] as string[]
  }

  try {
    await db.transaction(async (tx) => {
      // Process tags
      if (type === 'tags' || type === 'both') {
        for (const fileId of targetFileIds) {
          // Get all tags for this file
          const fileMappings = await tx.select({
            tagId: breTagMapStaging.tagId,
            tagName: breTagsStaging.name
          })
          .from(breTagMapStaging)
          .leftJoin(breTagsStaging, eq(breTagMapStaging.tagId, breTagsStaging.id))
          .where(and(
            eq(breTagMapStaging.sessionId, sessionId),
            eq(breTagMapStaging.fileId, fileId)
          ))

          for (const mapping of fileMappings) {
            if (!mapping.tagName) continue

            // Check oc_systemtag for existing tag by name (deduplication)
            const existingTag = await tx.select({ id: ocSystemtag.id })
              .from(ocSystemtag)
              .where(eq(ocSystemtag.name, mapping.tagName))
              .limit(1)

            let systemTagId: number

            if (existingTag.length > 0) {
              // Tag exists - reuse existing ID
              systemTagId = Number(existingTag[0].id)
            } else {
              // Tag does not exist - insert new tag (no color, managed by Nextcloud)
              const inserted = await tx.insert(ocSystemtag)
                .values({
                  name: mapping.tagName,
                  visibility: 1,
                  editable: 1
                })
                .returning({ id: ocSystemtag.id })
              systemTagId = Number(inserted[0].id)
            }

            // Insert into production oc_systemtag_object_mapping (use 'files' for Nextcloud compatibility)
            const existingMapping = await tx.select()
              .from(ocSystemtagObjectMapping)
              .where(and(
                eq(ocSystemtagObjectMapping.systemtagid, systemTagId),
                eq(ocSystemtagObjectMapping.objectid, fileId)
              ))
              .limit(1)

            if (existingMapping.length === 0) {
              await tx.insert(ocSystemtagObjectMapping).values({
                systemtagid: systemTagId,
                objectid: fileId,
                objecttype: 'files'
              })
            }

            results.tagsPushed += 1
          }
        }
      }

      // Process descriptions
      if (type === 'descriptions' || type === 'both') {
        for (const fileId of targetFileIds) {
          // Get staged description for this file
          const stagedDescs = await tx.select()
            .from(breDescriptionsStaging)
            .where(and(
              eq(breDescriptionsStaging.sessionId, sessionId),
              eq(breDescriptionsStaging.fileId, fileId)
            ))

          for (const staged of stagedDescs) {
            // Insert into production (trigger enforces max 3)
            await tx.insert(breDescriptions).values({
              fileId: staged.fileId,
              description: staged.description,
              pinned: false
            })
            results.descriptionsPushed += 1
          }
        }
      }

      // Process captions: dedupe into the pool (provenance 'ai') and create a
      // FILE-LEVEL link (gallery_image_id IS NULL) so the caption is a default
      // everywhere the file appears. Files absent from oc_filecache are skipped
      // with a reason rather than failing the whole transaction.
      if (wantsCaptions) {
        for (const fileId of targetFileIds) {
          const stagedCaps = await tx.select()
            .from(breCaptionsStaging)
            .where(and(
              eq(breCaptionsStaging.sessionId, sessionId),
              eq(breCaptionsStaging.fileId, fileId)
            ))

          for (const staged of stagedCaps) {
            const captionText = String(staged.caption || '').trim()
            if (!captionText) continue

            const numericFileId = parseInt(staged.fileId, 10)
            if (!Number.isFinite(numericFileId)) {
              results.captionsSkipped.push({ fileId: staged.fileId, reason: 'Invalid file id' })
              continue
            }

            // The junction's file_id FK references oc_filecache.fileid, so the file
            // must exist there. Skip (don't fail) when it doesn't.
            const fileExists = await tx.execute(
              sql`SELECT 1 FROM oc_filecache WHERE fileid = ${numericFileId}::bigint LIMIT 1`
            )
            if (!fileExists || (fileExists as any).rowCount === 0) {
              results.captionsSkipped.push({ fileId: staged.fileId, reason: 'File not found in oc_filecache' })
              continue
            }

            // Case-insensitive dedupe against the pool (same rule as the manual
            // caption endpoint), so we never create duplicate pool rows.
            const existing = await tx.select({ captionId: captionsPool.captionId })
              .from(captionsPool)
              .where(sql`LOWER(caption) = ${captionText.toLowerCase()}`)
              .limit(1)

            let poolCaptionId: number
            if (existing[0]) {
              poolCaptionId = existing[0].captionId
            } else {
              const inserted = await tx.insert(captionsPool)
                .values({
                  caption: captionText,
                  createdById: Number(sessionId),
                  provenance: 'ai',
                })
                .returning({ captionId: captionsPool.captionId })
              poolCaptionId = inserted[0].captionId
            }

            // Create the file-level link if it does not already exist.
            // onConflictDoNothing makes re-pushing idempotent.
            await tx.insert(galleryImageCaptions)
              .values({
                galleryImageId: null,
                fileId: numericFileId,
                captionId: poolCaptionId,
                isMain: false,
                createdById: Number(sessionId),
              })
              .onConflictDoNothing()

            results.captionsPushed += 1
          }
        }
      }

      // Clear staged data for pushed files
      if (targetFileIds.length > 0) {
        if (wantsTags) {
          await tx.delete(breTagMapStaging)
            .where(and(
              eq(breTagMapStaging.sessionId, sessionId),
              inArray(breTagMapStaging.fileId, targetFileIds)
            ))
        }

        if (wantsDescriptions) {
          await tx.delete(breDescriptionsStaging)
            .where(and(
              eq(breDescriptionsStaging.sessionId, sessionId),
              inArray(breDescriptionsStaging.fileId, targetFileIds)
            ))
        }

        if (wantsCaptions) {
          await tx.delete(breCaptionsStaging)
            .where(and(
              eq(breCaptionsStaging.sessionId, sessionId),
              inArray(breCaptionsStaging.fileId, targetFileIds)
            ))
        }

        // Clean up orphaned tags (tags with no mappings for this session)
        const mappedTagIds = await tx.select({ tagId: breTagMapStaging.tagId })
          .from(breTagMapStaging)
          .where(eq(breTagMapStaging.sessionId, sessionId))

        const mappedTagIdSet = new Set(mappedTagIds.map((m: any) => m.tagId))

        // Delete tags that are no longer mapped
        const allTags = await tx.select({ id: breTagsStaging.id })
          .from(breTagsStaging)
          .where(eq(breTagsStaging.sessionId, sessionId))

        for (const tag of allTags) {
          if (!mappedTagIdSet.has(tag.id)) {
            await tx.delete(breTagsStaging)
              .where(and(
                eq(breTagsStaging.sessionId, sessionId),
                eq(breTagsStaging.id, tag.id)
              ))
          }
        }
      }
    })
  } catch (error: any) {
    // Transaction failed — staging data is preserved
    results.errors.push(`Transaction failed: ${error.message}`)
  }

  return {
    success: results.errors.length === 0,
    ...results,
    filesProcessed: targetFileIds.length
  }
})
