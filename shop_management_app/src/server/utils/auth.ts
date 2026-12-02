// Authentication utilities
// Handles password verification against Nextcloud Argon2id hashes
// Handles Nextcloud group-based role synchronization

import { verify as argonVerify } from '@node-rs/argon2'
import { eq, asc, sql, inArray, and, or, isNotNull } from 'drizzle-orm'
import { getDb } from '~/lib/db'
import { userAccounts, ocGroupUser, ocGroups, ocAccounts, companies, userCompanies } from '~/lib/auth-schema'

/**
 * Verify a password against a Nextcloud Argon2id hash.
 * Renamed from verifyPassword to avoid conflict with nuxt-auth-utils.
 */
export async function verifyNextcloudPassword(plainPassword: string, hash: string): Promise<boolean> {
  try {
    if (!hash.startsWith('3|$argon2id$')) {
      console.error('[auth] Unsupported password hash type:', hash.substring(0, 10))
      return false
    }

    const fullHash = hash.substring(2)
    return await argonVerify(fullHash, Buffer.from(plainPassword, 'utf-8'))
  } catch (error) {
    console.error('[auth] Password verification error:', error)
    return false
  }
}

/**
 * Get the current user's role from the session.
 */
export async function getUserRoleFromSession(event: any) {
  // getUserSession is auto-imported by nuxt-auth-utils
  const session = await getUserSession(event)
  
  if (!session?.userId) {
    return null
  }

  const db = getDb()
  const user = await db
    .select()
    .from(userAccounts)
    .where(eq(userAccounts.id, session.userId))
    .limit(1)

  if (!user.length || !user[0]?.isActive) {
    return null
  }

  const userData = user[0]
  return {
    id: userData.id,
    nextcloudUid: userData.nextcloudUid,
    role: userData.role,
    allowedGalleryIds: userData.allowedGalleryIds || [],
  }
}

/**
 * Check if the current user has the required role.
 * Role hierarchy: admin > user > guest
 */
export function hasRole(userRole: string | null, requiredRole: string): boolean {
  const roleHierarchy = { guest: 0, user: 1, admin: 2 }
  const userLevel = roleHierarchy[userRole as keyof typeof roleHierarchy] ?? -1
  const requiredLevel = roleHierarchy[requiredRole as keyof typeof roleHierarchy] ?? -1
  
  return userLevel >= requiredLevel
}

/**
 * Get all Nextcloud groups for a user.
 */
export async function getUserNextcloudGroups(uid: string): Promise<string[]> {
  const db = getDb()
  const groups = await db
    .select({ gid: ocGroupUser.gid })
    .from(ocGroupUser)
    .where(eq(ocGroupUser.uid, uid))
    .orderBy(asc(ocGroupUser.gid))
  return groups.map(g => g.gid)
}

/**
 * Determine role based on Nextcloud group membership.
 * Priority: Guest group > admin group > default (user)
 */
export function getRoleFromGroups(groupIds: string[], defaultRole: string): 'guest' | 'user' | 'admin' {
  if (groupIds.includes('Guest')) return 'guest'
  if (groupIds.includes('admin')) return 'admin'
  return (defaultRole === 'guest' || defaultRole === 'admin' ? defaultRole : 'user') as 'guest' | 'user' | 'admin'
}

/**
 * Get display name from oc_accounts JSON data.
 */
export function getDisplayNameFromData(data: string): string {
  try {
    const parsed = JSON.parse(data)
    return parsed.displayname?.value || ''
  } catch {
    return ''
  }
}

/**
 * Get email from oc_accounts JSON data.
 */
export function getEmailFromData(data: string): string {
  try {
    const parsed = JSON.parse(data)
    return parsed.email?.value || ''
  } catch {
    return ''
  }
}

/**
 * Get all Nextcloud users with their account data.
 */
export async function getAllNextcloudUsers() {
  const db = getDb()
  const accounts = await db
    .select({
      uid: ocAccounts.uid,
      data: ocAccounts.data,
    })
    .from(ocAccounts)
    .orderBy(asc(ocAccounts.uid))
  return accounts
}

/**
 * Sync all Nextcloud users to bre_user_accounts.
 * Creates entries for new users and updates roles for existing users.
 */
export async function syncNextcloudUsers() {
  const db = getDb()
  const defaultRole = process.env.DEFAULT_ROLE || 'user'

  // Get all Nextcloud accounts
  const accounts = await getAllNextcloudUsers()
  
  // Get all group memberships
  const groupMemberships = await db
    .select({
      uid: ocGroupUser.uid,
      gid: ocGroupUser.gid,
    })
    .from(ocGroupUser)
  
  // Get all existing bre_user_accounts entries
  const existingAccounts = await db
    .select({
      id: userAccounts.id,
      nextcloudUid: userAccounts.nextcloudUid,
      role: userAccounts.role,
    })
    .from(userAccounts)

  const existingMap = new Map(existingAccounts.map(a => [a.nextcloudUid, a]))
  const groupMap = new Map<string, string[]>()
  
  // Build group map: uid -> [groupIds]
  for (const membership of groupMemberships) {
    const existing = groupMap.get(membership.uid) || []
    existing.push(membership.gid)
    groupMap.set(membership.uid, existing)
  }

  const results = {
    synced: 0,
    created: 0,
    updated: 0,
    errors: [] as string[],
  }

  for (const account of accounts) {
    const uid = account.uid
    const groups = groupMap.get(uid) || []
    const role = getRoleFromGroups(groups, defaultRole)
    const existing = existingMap.get(uid)

    try {
      if (!existing) {
        // Create new entry
        await db.insert(userAccounts).values({
          nextcloudUid: uid,
          role: role,
          isActive: true,
        })
        results.created++
        results.synced++
      } else {
        // Update role if changed
        if (existing.role !== role) {
          await db
            .update(userAccounts)
            .set({ role })
            .where(eq(userAccounts.id, existing.id))
          results.updated++
          results.synced++
        } else {
          results.synced++
        }
      }
    } catch (error) {
      console.error(`[sync] Error syncing user ${uid}:`, error)
      results.errors.push(`Failed to sync ${uid}: ${error}`)
    }
  }

  return results
}

// ============================================================
// Company Scoping Utilities (migration 008)
// ============================================================

/**
 * Resolve all company IDs for a user.
 * Admins and regular users bypass company scoping (return null).
 * Guests return their assigned company IDs.
 */
export async function resolveUserCompanies(
  userId: number,
  role: string
): Promise<{ companyIds: number[] | null; role: string }> {
  // Admins and users bypass company scoping
  if (role === 'admin' || role === 'user') {
    return { companyIds: null, role }
  }

  // For guests, resolve all assigned companies
  const db = getDb()
  const userCompanyRows = await db
    .select({ companyId: userCompanies.companyId })
    .from(userCompanies)
    .where(eq(userCompanies.userId, userId))

  const companyIds = userCompanyRows.map(r => r.companyId)
  return { companyIds, role: 'guest' }
}

/**
 * Extract email domain from an email address.
 * e.g., "user@acme.com" -> "acme.com"
 */
export function extractEmailDomain(email: string): string | null {
  if (!email || !email.includes('@')) return null
  return email.split('@')[1]?.toLowerCase() || null
}

/**
 * Auto-assign a user to a company based on their email domain.
 * Only runs for guests with no company assignments.
 * Returns the assigned company ID or null.
 */
export async function autoAssignUserToCompanyByEmail(
  userId: number,
  role: string,
  email: string
): Promise<number | null> {
  // Only auto-assign guests with no company
  if (role !== 'guest') return null
  if (!email) return null

  const domain = extractEmailDomain(email)
  if (!domain) return null

  const db = getDb()

  // Check if user already has company assignments
  const existing = await db
    .select({ count: sql<number>`COUNT(*)` })
    .from(userCompanies)
    .where(eq(userCompanies.userId, userId))

  if (existing[0].count > 0) return null

  // Find matching company by domain or email_regex
  const matchedCompanies = await db
    .select({ id: companies.id })
    .from(companies)
    .where(
      and(
        eq(companies.isActive, true),
        or(
          eq(companies.domain, domain),
          and(
            isNotNull(companies.emailRegex),
            sql`${companies.emailRegex} ~ ${domain}`
          )
        )
      )
    )
    .limit(1)

  if (matchedCompanies.length === 0) return null

  // Assign the user to the matched company (assigned by system/admin=1)
  const [assignment] = await db
    .insert(userCompanies)
    .values({
      userId,
      companyId: matchedCompanies[0].id,
      assignedBy: 1, // system/admin
      assignedAt: new Date(),
    })
    .returning({ companyId: userCompanies.companyId })

  console.log(`[auth] Auto-assigned user ${userId} to company ${assignment.companyId} (domain: ${domain})`)
  return assignment.companyId
}

/**
 * Get all active companies.
 */
export async function getAllActiveCompanies() {
  const db = getDb()
  return db
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      emailRegex: companies.emailRegex,
      isActive: companies.isActive,
      createdAt: companies.createdAt,
    })
    .from(companies)
    .where(eq(companies.isActive, true))
    .orderBy(asc(companies.name))
}

/**
 * Get a company by ID.
 */
export async function getCompanyById(id: number) {
  const db = getDb()
  const result = await db
    .select()
    .from(companies)
    .where(eq(companies.id, id))
    .limit(1)
  return result[0] || null
}

/**
 * Get all company assignments for a user.
 */
export async function getUserCompanyAssignments(userId: number) {
  const db = getDb()
  return db
    .select({
      userId: userCompanies.userId,
      companyId: userCompanies.companyId,
      companyName: companies.name,
      assignedBy: userCompanies.assignedBy,
      assignedAt: userCompanies.assignedAt,
    })
    .from(userCompanies)
    .leftJoin(companies, eq(userCompanies.companyId, companies.id))
    .where(eq(userCompanies.userId, userId))
    .orderBy(asc(companies.name))
}

/**
 * Assign a user to a company (admin action).
 */
export async function assignUserToCompany(
  userId: number,
  companyId: number,
  assignedBy: number
): Promise<boolean> {
  const db = getDb()

  // Check if already assigned
  const existing = await db
    .select({ count: drizzleSql<number>`COUNT(*)` })
    .from(userCompanies)
    .where(
      drizzleSql`${userCompanies.userId} = ${userId} AND ${userCompanies.companyId} = ${companyId}`
    )

  if (existing[0].count > 0) return false

  await db.insert(userCompanies).values({
    userId,
    companyId,
    assignedBy,
    assignedAt: new Date(),
  })

  return true
}

/**
 * Remove a user's assignment to a company (admin action).
 */
export async function removeUserFromCompany(
  userId: number,
  companyId: number
): Promise<boolean> {
  const db = getDb()
  const result = await db
    .delete(userCompanies)
    .where(
      drizzleSql`${userCompanies.userId} = ${userId} AND ${userCompanies.companyId} = ${companyId}`
    )
  return result.rowsAffected > 0
}

/**
 * Get member count for a company.
 */
export async function getCompanyMemberCount(companyId: number): Promise<number> {
  const db = getDb()
  const result = await db
    .select({ count: drizzleSql<number>`COUNT(*)` })
    .from(userCompanies)
    .where(eq(userCompanies.companyId, companyId))
  return parseInt(result[0]?.count || '0', 10)
}
