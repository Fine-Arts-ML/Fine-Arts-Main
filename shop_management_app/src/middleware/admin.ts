// Admin Route Middleware
// Protects routes that require admin role.
//
// On a HARD PAGE REFRESH the client-side user state starts empty and is
// re-populated asynchronously via `/api/auth/session`. This middleware MUST
// await that check before deciding — otherwise a logged-in admin refreshing
// an admin page would be bounced to /login.

export default defineNuxtRouteMiddleware(async (to, from) => {
  const { user, isAuthenticated, checkSession, isLoading } = useAuth()

  // Wait for auth state to resolve (same strategy as guest.global.ts)
  if (!isAuthenticated.value || !user.value) {
    if (isLoading.value) {
      const start = Date.now()
      while (isLoading.value && Date.now() - start < 5000) {
        await new Promise((r) => setTimeout(r, 50))
      }
    } else {
      try {
        await checkSession()
      } catch (e) {
        console.error('[admin-middleware] Session check failed:', e)
      }
    }
  }

  if (!isAuthenticated.value || !user.value) {
    return navigateTo('/login')
  }

  // Check admin role
  if (user.value.role !== 'admin') {
    return navigateTo('/access-denied')
  }
})
