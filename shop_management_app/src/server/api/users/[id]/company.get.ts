// Get company assignments for a user (admin only)
import { getDb } from '~/lib/db'
import { userCompanies, companies } from '~/lib/auth-schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event: any) => {
  const user = event.context.user
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const targetUserId = parseInt(getRouterParam(event, 'id') || '0', 10)
  if (!targetUserId || isNaN(targetUserId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid user ID is required' })
  }

  const db = getDb()

  const assignments = await db
    .select({
      userId: userCompanies.userId,
      companyId: userCompanies.companyId,
      assignedBy: userCompanies.assignedBy,
      assignedAt: userCompanies.assignedAt,
      companyName: companies.name,
    })
    .from(userCompanies)
    .leftJoin(companies, eq(userCompanies.companyId, companies.id))
    .where(eq(userCompanies.userId, targetUserId))

  return assignments
})
