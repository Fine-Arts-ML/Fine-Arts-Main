/**
 * Composable for authentication management.
 * Handles login state, user info, and authentication operations.
 *
 * The session is resolved ONCE during SSR (see `useAsyncData` below) and
 * hydrated from the payload — this composable runs on BOTH sides, so it must
 * never import server-only code at module scope.
 *
 * Full narrative: §10.1 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
 */

import type { UserAccount } from '~/lib/auth-schema'

export interface AuthUser {
  id: number
  username: string
  displayName: string
  role: 'guest' | 'user' | 'admin'
  allowedGalleryIds: number[]
}

interface UseAuthReturn {
  user: Ref<AuthUser | null>
  isAuthenticated: Ref<boolean>
  isLoading: Ref<boolean>
  error: Ref<string | null>
  login: (username: string, password: string) => Promise<void>
  logout: () => Promise<void>
  checkSession: () => Promise<void>
  hasRole: (requiredRole: 'guest' | 'user' | 'admin') => boolean
  isAdmin: ComputedRef<boolean>
  isUser: ComputedRef<boolean>
  isGuest: ComputedRef<boolean>
}

export function useAuth(): UseAuthReturn {
  const user = useState<AuthUser | null>('auth-user', () => null)
  const isLoading = useState('auth-loading', () => false)
  const error = useState('auth-error', () => null)

  // Computed role checks
  const isAdmin = computed(() => user.value?.role === 'admin')
  const isUser = computed(() => user.value?.role === 'user' || user.value?.role === 'admin')
  const isGuest = computed(() => user.value?.role === 'guest')

  // Check if user has required role (admin > user > guest hierarchy)
  function hasRole(requiredRole: 'guest' | 'user' | 'admin'): boolean {
    if (!user.value) return false
    
    const roleHierarchy = { guest: 0, user: 1, admin: 2 }
    const userLevel = roleHierarchy[user.value.role] ?? -1
    const requiredLevel = roleHierarchy[requiredRole] ?? -1
    
    return userLevel >= requiredLevel
  }

  // Shared in-flight session-check promise so concurrent callers join ONE check.
  let sessionCheckInFlight: Promise<void> | null = null

  /**
   * Re-validate the session against the server. NOT called on page load any
   * more — the SSR `useAsyncData` below already resolved the session.
   * Never clears `user` on a failure: "could not confirm" ≠ "logged out".
   * See §10.1 of the findings document.
   */
  async function checkSession(): Promise<void> {
    if (user.value) return // Already loaded
    if (sessionCheckInFlight) return sessionCheckInFlight // Join in-flight check

    isLoading.value = true
    error.value = null

    sessionCheckInFlight = (async () => {
      try {
        const result = await $fetch<{ authenticated: boolean; user?: AuthUser }>('/api/auth/session')

        if (result.authenticated && result.user) {
          user.value = result.user
        }
        // ⚠️ Deliberately does NOT clear `user` when unauthenticated: a failed
        // re-check means "could not confirm", not "logged out". Clearing here
        // was how the old design logged users out on refresh.
      } catch (e) {
        console.error('[auth] Session check failed:', e)
        // Same rule: never clear on a transport error.
      } finally {
        isLoading.value = false
        sessionCheckInFlight = null
      }
    })()

    return sessionCheckInFlight
  }

  // Login
  async function login(username: string, password: string): Promise<void> {
    isLoading.value = true
    error.value = null

    try {
      await $fetch('/api/auth/login', {
        method: 'POST',
        body: { username, password },
      })

      await checkSession()
    } catch (e: any) {
      error.value = e?.data?.statusMessage || e?.statusMessage || 'Login failed'
      throw e
    } finally {
      isLoading.value = false
    }
  }

  // Logout
  async function logout(): Promise<void> {
    try {
      await $fetch('/api/auth/logout', { method: 'POST' })
    } catch (e) {
      console.error('[auth] Logout error:', e)
    } finally {
      user.value = null
      navigateTo('/login')
    }
  }

  /**
   * Resolve the session ONCE during SSR so the server and the first client
   * render agree. `NO_SESSION` is a sentinel, not `null`: `useAsyncData`
   * treats a null resolution as "handler failed" and may re-issue it.
   * Full narrative: §10.1 of the findings document.
   */
  const NO_SESSION: AuthUser = {
    id: -1,
    username: '',
    displayName: '',
    role: 'guest',
    allowedGalleryIds: [],
  }

  const { data: sessionData } = useAsyncData<AuthUser>(
    'auth-session',
    async () => {
      // Client branch: only reached for client-only navigations where SSR did
      // not run. For an SSR'd page this handler never re-runs on the client.
      if (!import.meta.server) {
        try {
          const result = await $fetch<{ authenticated: boolean; user?: AuthUser }>(
            '/api/auth/session'
          )
          if (result.authenticated && result.user) return result.user
        } catch (e) {
          console.error('[auth] Session check failed:', e)
        }
        return NO_SESSION
      }

      const event = useRequestEvent()
      if (!event) return NO_SESSION

      // Dynamic import keeps pg/drizzle/argon2 out of the client bundle —
      // a static import of a server-only module would be pulled into the
      // client graph by the bundler. See §10.1 of the findings document.
      const { resolveSessionUser } = await import('~/server/utils/sessionResolver')
      const resolved = await resolveSessionUser(event)
      return resolved ?? NO_SESSION
    },
    {
      default: () => NO_SESSION,
      server: true,
    }
  )

  /**
   * Mirror the resolved session into the shared reactive state. This is the
   * ONLY writer of `user` outside login/logout. The `!resolved` guard stays
   * because `useAsyncData` can transiently expose `null` before settling.
   * See §10.1 of the findings document.
   */
  watchEffect(() => {
    const resolved = sessionData.value
    if (!resolved) {
      user.value = null
      isLoading.value = false
      return
    }
    // The sentinel (`id: -1`) means "resolved, but not authenticated".
    user.value = resolved.id === -1 ? null : resolved
    isLoading.value = false
  })

  return {
    user,
    isAuthenticated: computed(() => user.value !== null),
    isLoading,
    error,
    login,
    logout,
    checkSession,
    hasRole,
    isAdmin,
    isUser,
    isGuest,
  }
}
