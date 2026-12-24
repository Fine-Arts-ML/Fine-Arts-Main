/**
 * One permission rule for the gallery tooling: **admin and user are the same.**
 *
 * The gallery tooling is a shared workspace, so the old per-endpoint
 * "is this YOUR gallery" ownership guard was the wrong question. Guests remain
 * excluded everywhere — they reach galleries through `getAccessibleGalleryIds()`
 * in `guestScope.ts`, a different question.
 *
 * Full narrative — the fourteen drifted copies and why one definition wins:
 * §10.5 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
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