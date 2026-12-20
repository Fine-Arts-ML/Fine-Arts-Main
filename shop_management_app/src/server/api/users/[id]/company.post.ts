// Assign a user to a company (admin only)
import { getDb } from '~/lib/db'
import { userAccounts, userCompanies, companies } from '~/lib/auth-schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const targetUserId = parseInt(getRouterParam(event, 'id') || '0', 10)
  if (!targetUserId || isNaN(targetUserId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid user ID is required' })
  }

  const body = await readBody(event)
  const { companyId } = body

  if (!companyId || isNaN(companyId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid company ID is required' })
  }

  const db = getDb()

  // Verify target user exists
  const targetUser = await db
    .select()
    .from(userAccounts)
    .where(eq(userAccounts.id, targetUserId))
    .limit(1)

  if (targetUser.length === 0) {
    throw createError({ statusCode: 404, statusMessage: 'User not found' })
  }

  // Verify company exists and is active
  const company = await db
    .select()
    .from(companies)
    .where(eq(companies.id, companyId))
    .limit(1)

  if (company.length === 0) {
    throw createError({ statusCode: 404, statusMessage: 'Company not found' })
  }

  if (!company[0].isActive) {
    throw createError({ statusCode: 400, statusMessage: 'Cannot assign to a deactivated company' })
  }

  // Assign user to company
  const result = await db
    .insert(userCompanies)
    .values({
      userId: targetUserId,
      companyId: companyId,
      assignedBy: user.id,
      assignedAt: new Date(),
    })
    .onConflictDoNothing() // Ignore if already assigned
    .returning({
      companyId: userCompanies.companyId,
      assignedAt: userCompanies.assignedAt,
    })

  const assignment = result[0]

  return {
    success: true,
    userId: targetUserId,
    companyId: assignment?.companyId ?? companyId,
    assignedAt: assignment?.assignedAt?.toISOString() ?? new Date().toISOString(),
    message: `User ${targetUser[0].nextcloudUid} assigned to company ${company[0].name}`,
  }
})
