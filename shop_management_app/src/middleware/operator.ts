/**
 * Operator Route Middleware — admin OR user.
 *
 * WHY THIS EXISTS
 * ---------------
 * There was one route middleware for "restricted" pages and it meant **admin
 * only**, so every non-admin page had to be built without it. That produced a
 * split no one chose deliberately:
 *
 *   - `tags-pipeline` (admin + user) — Scan Files, Generator, Review Data
 *   - `admin`         (admin ONLY)   — Tags & Descriptions Manager,
 *                                      Annotations & Interest, all of App Settings
 *
 * The result was that a `user` could run the whole tag pipeline — scan,
 * generate, review — and then be bounced off the one page where they apply the
 * result. The sidebar showed the link either way, so the only feedback was an
 * Access Denied page.
 *
 * `admin` and `operator` are now two different questions, asked by two
 * differently-named middlewares:
 *
 *   operator  → admin or user  (day-to-day tooling)
 *   admin     → admin only     (App Settings, accounts, companies)
 *
 * The name is the documentation. Before this, "which pages can a user reach"
 * could only be answered by reading nine `definePageMeta` blocks.
 *
 * Pages that use THIS middleware:
 *   - /annotations-interest          Annotations & Interest
 *   - /tags-and-tagging/sync        Tags & Descriptions Manager
 *
 * Pages that stay on `admin` (App Settings and everything under it).
 *
 * Auth-state handling mirrors `admin.ts` and `guest.global.ts`: on a hard
 * refresh the client-side user starts empty and is repopulated asynchronously
 * by `/api/auth/session`, so the check must wait for it rather than redirect a
 * logged-in operator to /login.
 *
 * NOTE: this is CLIENT-SIDE ROUTE middleware. It is a navigation guard, not a
 * permission boundary — every API endpoint still enforces its own role via
 * `requireOperator()` / `requireRole()`. See §8.3a of the findings document.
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