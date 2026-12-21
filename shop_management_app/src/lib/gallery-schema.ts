// Gallery Schema Definitions
// This file defines the database schema for the gallery management feature
// Note: Uses oc_filecache.fileid (bigint PK) as the canonical file identifier

import { pgTable, serial, varchar, text, integer, boolean, timestamp, bigint, uniqueIndex, index, check, type PgTableExtraConfig } from 'drizzle-orm/pg-core'
import { sql } from 'drizzle-orm'
import { userAccounts } from './auth-schema'
import { ocFilecache } from './nextcloud-schema'

// --- Global Caption Pool ---
// NOTE: this is a TEXT DEDUPE DICTIONARY. A caption is only available to a given file
// when a row in `galleryImageCaptions` links it (see the dual-scope rules below).
export const captions = pgTable('bre_captions', {
  captionId: serial('caption_id').primaryKey(),
  caption: text('caption').notNull().unique(),
  createdById: integer('created_by')
    .notNull()
    .references(() => userAccounts.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  // Provenance of the caption TEXT (authorship), NOT where it was surfaced.
  // Named `provenance` deliberately: the client-side GalleryImageCaption type already
  // uses `source` for 'shop' | 'gallery'.
  provenance: varchar('provenance', { length: 32 }).notNull().default('manual'),
})

// Gallery Master Table
export const galleries = pgTable('bre_galleries', {
  id: serial('id').primaryKey(),
  name: varchar('name', { length: 255 }).notNull(),
  description: text('description'),
  createdById: integer('created_by').notNull().references(() => userAccounts.id),
  updatedById: integer('updated_by').references(() => userAccounts.id),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// Gallery Access Table (maps guests to galleries)
export const galleryAccess = pgTable('bre_gallery_access', {
  galleryId: integer('gallery_id').notNull().references(() => galleries.id, { onDelete: 'cascade' }),
  guestUserId: integer('guest_user_id').notNull().references(() => userAccounts.id),
  grantedById: integer('granted_by').notNull().references(() => userAccounts.id),
  grantedAt: timestamp('granted_at').notNull().defaultNow(),
})

// Gallery-Image Mapping Table
// References oc_filecache.fileid (bigint PK) as the canonical file identifier
export const galleryImages = pgTable('bre_gallery_images', {
  id: serial('id').primaryKey(),
  galleryId: integer('gallery_id').notNull().references(() => galleries.id, { onDelete: 'cascade' }),
  fileId: bigint('file_id', { mode: 'number' }).notNull().references(() => ocFilecache.fileid),
  displayOrder: integer('display_order').notNull().default(0),
  addedById: integer('added_by').notNull().references(() => userAccounts.id),
  addedAt: timestamp('added_at').notNull().defaultNow(),
})

// Gallery Image Captions Table — DUAL SCOPE.
// A link is scoped to EITHER a gallery image OR a file, never both being NULL:
//
//   gallery_image_id set   -> "this caption applies to this image in THIS gallery"
//                             (per-gallery caption choice; `isMain` is per gallery image)
//   gallery_image_id NULL  -> "this caption applies to the FILE everywhere"
//                             (file-level default; works for files in no gallery yet)
//
// Writes stay gallery-scoped so one gallery can never mutate another's selection.
// File-level rows are produced by the caption generator / pre-gallery edits.
export const galleryImageCaptions = pgTable('bre_gallery_image_captions', {
  id: serial('id').primaryKey(),
  // Nullable: NULL marks a file-level link (see above). Migration 011.
  galleryImageId: integer('gallery_image_id')
    .references(() => galleryImages.id, { onDelete: 'cascade' }),
  // Populated for both scopes; enables file-level lookups without a gallery hop.
  fileId: bigint('file_id', { mode: 'number' })
    .references(() => ocFilecache.fileid, { onDelete: 'cascade' }),
  captionId: integer('caption_id')
    .notNull()
    .references(() => captions.captionId, { onDelete: 'cascade' }),
  // Main flag. Meaningful per gallery image; for file-level rows it is only a
  // preference among file-level defaults and never overrides a gallery's own main.
  isMain: boolean('is_main').notNull().default(false),
  createdById: integer('created_by')
    .notNull()
    .references(() => userAccounts.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
}, (table) => ({
  // A link must be scoped to something (gallery image OR file).
  hasScope: check('chk_gic_has_scope', sql`
    ${table.galleryImageId} IS NOT NULL OR ${table.fileId} IS NOT NULL
  `),
  indexes: {
    // Partial indexes — Postgres treats NULLs as distinct, so a plain unique index
    // on (gallery_image_id, caption_id) would NOT constrain file-level rows.
    uqGicGalleryCaption: uniqueIndex('uq_gic_gallery_caption')
      .on(table.galleryImageId, table.captionId)
      .where(sql`${table.galleryImageId} IS NOT NULL`),
    uqGicFileCaption: uniqueIndex('uq_gic_file_caption')
      .on(table.fileId, table.captionId)
      .where(sql`${table.galleryImageId} IS NULL`),
    gicFileIdx: index('idx_gic_file').on(table.fileId),
  },
}))

// Import oc_filecache from nextcloud-schema (needed for galleryImages reference)
// Already imported above

// Type definitions
export type CaptionProvenance = 'manual' | 'ai'
export type CaptionScope = 'gallery' | 'file'

export type Caption = typeof captions.$inferSelect
export type NewCaption = typeof captions.$inferInsert
export type Gallery = typeof galleries.$inferSelect
export type NewGallery = typeof galleries.$inferInsert
export type GalleryAccess = typeof galleryAccess.$inferSelect
export type NewGalleryAccess = typeof galleryAccess.$inferInsert
export type GalleryImage = typeof galleryImages.$inferSelect
export type NewGalleryImage = typeof galleryImages.$inferInsert
export type GalleryImageCaption = typeof galleryImageCaptions.$inferSelect
export type NewGalleryImageCaption = typeof galleryImageCaptions.$inferInsert
