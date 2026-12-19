// Annotations Schema Definitions
// This file defines the database schema for likes, claims, annotations, and annotation messages
// Tables: bre_likes, bre_claims, bre_annotations, bre_annotation_messages

import { pgTable, serial, varchar, text, integer, boolean, timestamp, bigint, primaryKey } from 'drizzle-orm/pg-core'
import { userAccounts, companies } from './auth-schema'
import { galleries } from './gallery-schema'
import { ocFilecache } from './nextcloud-schema'

// --- Likes Table ---
// Tracks which users liked which gallery images
export const likes = pgTable('bre_likes', {
  id: serial('id').primaryKey(),
  galleryId: integer('gallery_id')
    .notNull()
    .references(() => galleries.id, { onDelete: 'cascade' }),
  fileId: bigint('file_id', { mode: 'number' })
    .notNull()
    .references(() => ocFilecache.fileid),
  userId: integer('user_id')
    .notNull()
    .references(() => userAccounts.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
})

// --- Claims Table ---
// Tracks which users claimed which gallery images with status
export const claims = pgTable('bre_claims', {
  id: serial('id').primaryKey(),
  galleryId: integer('gallery_id')
    .notNull()
    .references(() => galleries.id, { onDelete: 'cascade' }),
  fileId: bigint('file_id', { mode: 'number' })
    .notNull()
    .references(() => ocFilecache.fileid),
  userId: integer('user_id')
    .notNull()
    .references(() => userAccounts.id),
  status: varchar('status', { length: 20 })
    .notNull()
    .default('pending'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
  resolvedBy: integer('resolved_by').references(() => userAccounts.id),
  resolvedAt: timestamp('resolved_at'),
})

// --- Annotations Table ---
// Top-level annotation threads (one per annotation by a user on an image)
// Company-scoped: guests only see threads from their assigned companies
export const annotations = pgTable('bre_annotations', {
  id: serial('id').primaryKey(),
  galleryId: integer('gallery_id')
    .notNull()
    .references(() => galleries.id, { onDelete: 'cascade' }),
  fileId: bigint('file_id', { mode: 'number' })
    .notNull()
    .references(() => ocFilecache.fileid),
  userId: integer('user_id')
    .notNull()
    .references(() => userAccounts.id),
  companyId: integer('company_id').references(() => companies.id, { onDelete: 'set null' }),
  isEdited: boolean('is_edited').notNull().default(false),
  editedAt: timestamp('edited_at'),
  // Thread resolution (migration 010): resolved threads are frozen and archived
  isResolved: boolean('is_resolved').notNull().default(false),
  resolvedAt: timestamp('resolved_at'),
  resolvedBy: integer('resolved_by').references(() => userAccounts.id),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// --- Annotation Messages Table ---
// Individual messages within an annotation thread
export const annotationMessages = pgTable('bre_annotation_messages', {
  id: serial('id').primaryKey(),
  annotationId: integer('annotation_id')
    .notNull()
    .references(() => annotations.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => userAccounts.id),
  message: text('message').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  updatedAt: timestamp('updated_at').notNull().defaultNow(),
})

// --- Annotation Reads Table (migration 009) ---
// Tracks per-user read state for annotation threads (for unread badges)
export const annotationReads = pgTable('bre_annotation_reads', {
  annotationId: integer('annotation_id')
    .notNull()
    .references(() => annotations.id, { onDelete: 'cascade' }),
  userId: integer('user_id')
    .notNull()
    .references(() => userAccounts.id),
  lastReadAt: timestamp('last_read_at').notNull().defaultNow(),
}, (table) => ({
  pk: primaryKey({ columns: [table.annotationId, table.userId] }),
}))

// ============================================================
// Type Definitions
// ============================================================

/** Like record */
export type Like = typeof likes.$inferSelect
export type NewLike = typeof likes.$inferInsert

/** Claim record */
export type Claim = typeof claims.$inferSelect
export type NewClaim = typeof claims.$inferInsert
export type ClaimStatus = 'pending' | 'claimed' | 'declined'

/** Annotation thread record */
export type Annotation = typeof annotations.$inferSelect
export type NewAnnotation = typeof annotations.$inferInsert

/** Annotation message record */
export type AnnotationMessage = typeof annotationMessages.$inferSelect
export type NewAnnotationMessage = typeof annotationMessages.$inferInsert

/** Annotation thread with user info and messages */
export interface AnnotationThread {
  id: number
  galleryId: number
  fileId: number
  initialUserId: number
  initialUserName: string
  initialDisplayName: string
  initialMessage: string
  isEdited: boolean
  editedAt: string | null
  isResolved: boolean
  resolvedAt: string | null
  resolvedBy: number | null
  lastMessageAt: string
  messageCount: number
  hasUnanswered: boolean
  messages: AnnotationMessageWithUser[]
}

/** Annotation message with user info */
export interface AnnotationMessageWithUser {
  id: number
  annotationId: number
  userId: number
  userName: string
  displayName: string
  message: string
  createdAt: string
  isEdited: boolean
  editedAt: string | null
}

/** Filtered claim for admin dashboard */
export interface FilteredClaim {
  id: number
  galleryId: number
  galleryName: string
  fileId: number
  fileName: string
  previewUrl: string
  userId: number
  userName: string
  displayName: string
  status: ClaimStatus
  createdAt: string
  updatedAt: string
  annotationsCount: number
  unansweredCount: number
}

/** Like with user info for display */
export interface LikeWithUser {
  id: number
  galleryId: number
  fileId: number
  userId: number
  userName: string
  displayName: string
  createdAt: string
}

/** Claim with user info for display */
export interface ClaimWithUser {
  id: number
  galleryId: number
  fileId: number
  userId: number
  userName: string
  displayName: string
  status: ClaimStatus
  createdAt: string
  updatedAt: string
  resolvedBy: number | null
  resolvedAt: string | null
}

/** Unified activity item for the dashboard */
export interface ActivityItem {
  id: number
  types: ('like' | 'claim' | 'annotation')[]  // aggregated activity types
  claimStatuses: ('pending' | 'claimed' | 'declined')[]  // claim statuses only
  galleryId: number
  galleryName: string
  fileId: number
  fileName: string
  previewUrl: string
  userId: number
  userName: string
  displayName: string
  companyName?: string | null
  annotationsCount?: number
  unansweredCount?: number
  annotationIds?: number[]
  claimIds?: number[]
  latestCreatedAt: string
  createdAt: string
  /** Timestamp of the newest message across the row's threads (null if none) */
  lastAnnotationAt?: string | null
}

/** Guest info for dropdown */
export interface GuestInfo {
  userId: number
  userName: string
  displayName: string
  activityCount: number
}
