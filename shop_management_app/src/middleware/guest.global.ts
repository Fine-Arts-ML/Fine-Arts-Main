/**
 * Guest Route Middleware
 * Protects admin/user routes from guest access.
 * Guests are redirected to /guest (the guest portal).
 * Registered as a global middleware (guest.global.ts).
 *
 * Auth-state handling:
 * On a HARD PAGE REFRESH the client-side user state starts empty and is
 * re-populated asynchronously by the auth plugin (`plugins/auth.ts`) via
 * `/api/auth/session`. This middleware MUST await that check before making
 * any routing decision — otherwise `user` is still null and every refresh
 * would incorrectly redirect authenticated users to /login.
 *
 * A shared in-flight promise (module scope) guarantees a single session
 * check per page load, even though both `useAuth()` and this middleware
 * want to trigger one.
 */

export default defineNuxtRouteMiddleware(async (to, from) => {
  const { user, isGuest, checkSession, isLoading } = useAuth()

  const currentPath = to.path

  // Ensure auth state is resolved before routing decisions.
  if (!user.value) {
    if (isLoading.value) {
      // A session check is already in flight (started by useAuth()/the auth
      // plugin during app init). Wait for it instead of firing a duplicate.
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
