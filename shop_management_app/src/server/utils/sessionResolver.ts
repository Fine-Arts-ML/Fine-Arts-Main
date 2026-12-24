/**
 * Server-side session resolution — the SINGLE writer of the auth user.
 *
 * Reads the sealed session cookie directly via h3's `useSession` (no HTTP
 * hop) and looks the user up in the database. `useAuth()` calls this during
 * SSR; everyone else hydrates from that answer.
 *
 * Full narrative — why `useSession` and not `getUserSession`, why only
 * `name` + `password` are passed, why the password comes from the env:
 * §10.1 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
 */

import { eq } from 'drizzle-orm'
import { useSession } from 'h3'
import type { H3Event } from 'h3'
import { getDb } from '~/lib/db'
import { userAccounts, ocAccounts } from '~/lib/auth-schema'

export interface ResolvedSessionUser {
  id: number
  username: string
  displayName: string
  role: 'guest' | 'user' | 'admin'
  allowedGalleryIds: number[]
}

/**
 * Extract a display name from a Nextcloud `oc_accounts.data` JSON blob.
 * Deliberately NOT imported from `~/server/utils/auth` — that module pulls
 * in `@node-rs/argon2`. See §10.1 of the findings document.
 */
function displayNameFromAccountData(data: string): string {
  try {
    const parsed = JSON.parse(data)
    return parsed.displayname?.value || ''
  } catch {
    return ''
  }
}

/**
 * Resolve the request's session to a database-backed user, or `null`.
 *
 * Returns `null` for: no cookie, unseal failure, unknown user, or an account
 * that is no longer active. Callers must NOT clear existing client state on
 * the strength of `null` alone — "could not confirm" is not "logged out".
 *
 * ⚠️ Three deliberate choices, each learned the hard way (full narrative:
 * §10.1 of the findings document):
 *   - the password comes from the ENV, not `useRuntimeConfig()` (a Nuxt-app
 *     composable — it throws from this module's Vue context),
 *   - only `name` + `password` are passed to `useSession` (passing the
 *     write-side `maxAge` makes h3 reject every seal the app produced),
 *   - the cookie name is hardcoded to match `runtimeConfig.session.name`;
 *     rename it in nuxt.config.ts AND here together.
 */
export async function resolveSessionUser(event: H3Event): Promise<ResolvedSessionUser | null> {
  const password = process.env.NUXT_SESSION_PASSWORD || ''
  if (!password) {
    console.error('[auth] NUXT_SESSION_PASSWORD is not set — cannot read session cookie')
    return null
  }

  let sessionData: { user?: { id?: number } } | undefined
  try {
    const session = await useSession(event, { name: 'shop_session', password })
    sessionData = session.data as { user?: { id?: number } } | undefined
  } catch (e) {
    // A malformed/expired seal lands here. That is "no session", not an error.
    console.error('[auth] Session unseal failed:', e)
    return null
  }
  const sessionUserId = sessionData?.user?.id
  if (!sessionUserId) return null

  try {
    const db = getDb()
    const users = await db
      .select()
      .from(userAccounts)
      .where(eq(userAccounts.id, sessionUserId))
      .limit(1)

    const appUser = users[0]
    if (!appUser || !appUser.isActive) return null

    const accounts = await db
      .select({ data: ocAccounts.data })
      .from(ocAccounts)
      .where(eq(ocAccounts.uid, appUser.nextcloudUid))
      .limit(1)

    let displayName = appUser.nextcloudUid
    if (accounts[0]?.data) {
      const name = displayNameFromAccountData(accounts[0].data)
      if (name) displayName = name
    }

    const allowed = appUser.allowedGalleryIds
    return {
      id: appUser.id,
      username: appUser.nextcloudUid,
      displayName,
      role: appUser.role as ResolvedSessionUser['role'],
      allowedGalleryIds: Array.isArray(allowed) ? (allowed as number[]) : [],
    }
  } catch (e) {
    console.error('[auth] Session user lookup failed:', e)
    return null
  }
}