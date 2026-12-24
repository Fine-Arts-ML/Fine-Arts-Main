/**
 * Operator Route Middleware — admin OR user.
 *
 * `operator` and `admin` are two different questions, asked by two
 * differently-named middlewares. Pages on this middleware:
 * /annotations-interest, /tags-and-tagging/sync. App Settings stays `admin`.
 *
 * ⚠️ CLIENT-SIDE navigation guard, NOT a permission boundary — every API
 * endpoint still enforces its own role. Full narrative: §10.2 of
 * plans/APP-DOCUMENTATION-AND-FINDINGS.md.
 */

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
        console.error('[operator-middleware] Session check failed:', e)
      }
    }
  }

  if (!isAuthenticated.value || !user.value) {
    return navigateTo('/login')
  }

  // Guests are sent to the guest portal rather than a dead end, matching
  // tags-pipeline.ts: an access-denied page tells the operator nothing about
  // where they DO belong.
  if (user.value.role === 'guest') {
    return navigateTo('/guest')
  }

  // admin and user both pass. Anything else is rejected.
  if (user.value.role !== 'admin' && user.value.role !== 'user') {
    return navigateTo('/access-denied')
  }
})