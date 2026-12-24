// Auth Middleware
// Protects routes and attaches user info to event context

import { eq } from 'drizzle-orm'
import { userAccounts } from '~/lib/auth-schema'
import { getDb } from '~/lib/db'

export default defineEventHandler(async (event) => {
  const path = event.path
  
  // Public routes that don't require authentication
  const publicPaths = [
    '/api/auth/',
    '/login',
    '/api/files/preview-proxy/',
    '/api/settings/rag-models',
    '/_nuxt/',
  ]

  // Check if path is public
  const isPublic = publicPaths.some(p => path.startsWith(p))
  
  // API routes under /api/ (except public ones) require auth
  // Frontend pages (except /login) require auth
  const isApiRoute = path.startsWith('/api/') && !isPublic
  // ⚠️ FRONTEND PAGES ARE DELIBERATELY NOT GATED HERE — measured: the page
  // redirect fired even with a valid cookie. The app gates pages on the
  // client; the API gating below is the real boundary. Full narrative:
  // §10.1 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
  //
  // `isFrontendPage` is gone rather than set to `false` — a constant that is
  // always false invites the next reader to "fix" it back.
  if (isApiRoute) {
    // getUserSession is auto-imported by nuxt-auth-utils
    const session = await getUserSession(event)

    if (!session?.user?.id) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    // Get user account details and attach to context
    const db = getDb()
    const appUsers = await db
      .select()
      .from(userAccounts)
      .where(eq(userAccounts.id, session.user.id))
      .limit(1)

    if (!appUsers.length || !appUsers[0].isActive) {
      await clearUserSession(event)
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
    }

    const appUser = appUsers[0]
    event.context.user = {
      id: appUser.id,
      nextcloudUid: appUser.nextcloudUid,
      role: appUser.role,
      allowedGalleryIds: appUser.allowedGalleryIds || [],
    } as any
  }
})
