/**
 * One permission rule for the gallery tooling: **admin and user are the same.**
 *
 * WHY THIS EXISTS
 * ---------------
 * Fourteen endpoints each carried their own copy of the same guard:
 *
 * ```ts
 * if (user.role !== 'admin' && gallery.createdById !== user.id) throw 403
 * ```
 *
 * That line answers a different question than the one being asked. It means
 * "is this YOUR gallery", which is the *ownership* model. But the gallery tooling
 * is a **shared workspace**: an operator is expected to see what a colleague
 * added, open a gallery they did not create, and curate it. Applied to operators,
 * the guard made every gallery created by an admin read-only for a `user` — and
 * since every gallery on this instance was admin-created, a `user` could not edit
 * anything at all.
 *
 * So the rule is now: **any admin or user may do anything to any gallery,
 * including deleting it.** Guests remain excluded everywhere; they reach galleries
 * through `getAccessibleGalleryIds()` in `guestScope.ts`, which is a different
 * question ("what may this guest SEE") and is not widened by anything here.
 *
 * ONE DEFINITION, NOT FOURTEEN
 * ----------------------------
 * This is the same argument [`requireRole.ts`](./requireRole.ts) makes for the API
 * layer in general: near-identical duplicated guards are how one copy drifts. The
 * twelve that existed had already drifted — the likes/claims/annotations handlers
 * correctly allowed `user` through, while the gallery-write handlers did not, so
 * the same gallery was editable in one surface and read-only in another.
 *
 * @example
 *   requireGalleryOperator(event)          // throws 401/403
 *   const ok = canOperateGalleries(user)   // boolean, for conditional UI
 */

import { createError } from 'h3'
import type { Viewer } from '~/server/utils/guestScope'

/** Roles that share the gallery workspace. */
export const GALLERY_OPERATOR_ROLES = ['admin', 'user'] as const

/**
 * Whether a viewer may operate on ANY gallery.
 *
 * Guests are always false. Note this deliberately does NOT consult
 * `allowedGalleryIds` or ownership: in a shared workspace those are not the gate.
 */
export function canOperateGalleries(user: Viewer | null | undefined): boolean {
  if (!user) return false
  return (GALLERY_OPERATOR_ROLES as readonly string[]).includes(user.role)
}

/**
 * Throw unless the caller may operate on any gallery.
 *
 * Call this AFTER the gallery row has been loaded if you need it for anything
 * else — the permission itself does not depend on the row, which is the point.
 */
export function requireGalleryOperator(user: Viewer | null | undefined): void {
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }
  if (!canOperateGalleries(user)) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Only admins and users can manage galleries',
    })
  }
}