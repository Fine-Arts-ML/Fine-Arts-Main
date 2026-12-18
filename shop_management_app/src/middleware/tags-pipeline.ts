/**
 * Middleware that allows authenticated users (admin + user) but blocks guests.
 * Applied to all Tags & Tagging pipeline pages.
 *
 * On a HARD PAGE REFRESH the client-side user state starts empty and is
 * re-populated asynchronously via `/api/auth/session`. This middleware MUST
 * await that check before deciding — otherwise a refresh would incorrectly
 * redirect authenticated users to /login.
 */
import { useAuth } from '~/composables/useAuth'

export default defineNuxtRouteMiddleware(async (to, from) => {
  const { isAuthenticated, user, checkSession, isLoading } = useAuth()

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
        console.error('[tags-pipeline-middleware] Session check failed:', e)
      }
    }
  }

  if (!isAuthenticated.value || !user.value) {
    return navigateTo('/login')
  }

  // Guests should not access this section - redirect to guest portal
  if (user.value?.role === 'guest') {
    return navigateTo('/guest')
  }
})
