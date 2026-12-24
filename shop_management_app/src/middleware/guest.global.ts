/**
 * Guest Route Middleware — global navigation guard.
 * Redirects unauthenticated visitors to /login and guests to /guest.
 *
 * ⚠️ The redirect logic MUST NEVER RUN DURING SSR (see the guard below).
 * Full narrative: §10.1 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
 */

export default defineNuxtRouteMiddleware(async (to, from) => {
  const { user, isGuest, checkSession, isLoading } = useAuth()

  const currentPath = to.path

  // Ensure auth state is resolved before routing decisions (client-side only;
  // see the SSR guard below). With the single SSR session writer this wait is
  // normally a no-op, kept as a safety net.
  if (!user.value) {
    if (isLoading.value) {
      const start = Date.now()
      while (isLoading.value && Date.now() - start < 5000) {
        await new Promise((r) => setTimeout(r, 50))
      }
    } else {
      try {
        await checkSession()
      } catch (e) {
        console.error('[guest-middleware] Session check failed:', e)
      }
    }
  }

  // ⚠️ THIS MUST NEVER RUN DURING SSR — measured: /shops returned a 302 to
  // /login identically WITH and WITHOUT a valid cookie. The API boundary
  // (aa-auth.ts, 401/200) is the real one. See §10.1 of the findings doc.
  if (import.meta.server) {
    return
  }

  // If still no user after check, redirect to login
  // But don't redirect if already on login page (avoid infinite loop)
  if (!user.value && currentPath !== '/login') {
    return navigateTo('/login')
  }

  // If user is authenticated but not a guest, allow all routes
  if (user.value && !isGuest.value) {
    return
  }

  // If user is not authenticated and not on login page, redirect to login
  if (!user.value && currentPath !== '/login') {
    return navigateTo('/login')
  }

  // Only apply guest restrictions if user is authenticated as guest
  if (!user.value || !isGuest.value) {
    return
  }

  // Allowed routes for guests: guest portal, gallery viewer, my-activity
  // dashboard, guest artwork search, login, root
  const allowedPaths = ['/guest', '/gallery', '/my-activity', '/search-artwork', '/login', '/']

  // Check if current path is allowed for guests
  const isAllowed = allowedPaths.some((path) => {
    if (path === '/') return currentPath === '/' || currentPath === ''
    if (path === '/gallery') return currentPath.startsWith('/gallery')
    return currentPath === path
  })

  if (!isAllowed) {
    return navigateTo('/guest')
  }
})
