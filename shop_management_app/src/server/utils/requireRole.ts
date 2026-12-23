/**
 * Shared role guard for API endpoints.
 *
 * WHY THIS EXISTS
 * Every API endpoint is responsible for its own permissions. Neither of the two
 * middleware layers will do it for you:
 *
 *   - server/middleware/admin.ts deliberately passes non-admins through:
 *       if (user.role !== 'admin') return
 *   - middleware/guest.global.ts is CLIENT-SIDE ROUTE middleware. It stops a
 *     guest navigating to /files, but has no bearing on a fetch() to /api/...
 *
 * So a handler that never reads event.context.user is reachable by ANY
 * authenticated guest. That gap was found in /api/files/rag-search, which
 * returned every indexed file in the instance to a guest.
 *
 * WHY A HELPER INSTEAD OF INLINE CHECKS
 * Two styles were in use and they fail differently:
 *
 *   opt-IN   if (user.role === 'guest') throw 403   -- a new role slips through
 *   opt-OUT  if (user.role !== 'admin') throw 403   -- correct, but duplicated
 *
 * Naming the allowed roles is opt-out by construction, and one definition means
 * the next endpoint has something obvious to call.
 *
 * @example
 *   requireRole(event.context.user as Viewer, 'admin', 'user')
 */

import { createError } from 'h3'
import type { Viewer } from '~/server/utils/guestScope'

// `createError` is imported explicitly rather than relying on the Nitro
// auto-import: this is a util module, not a route handler, and an explicit
// import keeps it type-safe wherever it is called from.

/**
 * Throw unless the caller holds one of `roles`.
 *
 * @param user - `event.context.user` (set by server/middleware/aa-auth.ts)
 * @param roles - The roles permitted to proceed, e.g. 'admin', 'user'
 */
export function requireRole(
  user: Viewer | null | undefined,
  ...roles: Array<Viewer['role']>
): void {
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  if (!roles.includes(user.role)) {
    throw createError({
      statusCode: 403,
      statusMessage: `Requires role: ${roles.join(' or ')}`,
    })
  }
}

/**
 * Convenience for the common "operators only" case. Guests are always rejected.
 */
export function requireOperator(user: Viewer | null | undefined): void {
  requireRole(user, 'admin', 'user')
}