// Get current user's company assignments (for frontend)
import { getUserCompanyAssignments, getCompanyById } from '~/server/utils/auth'
import { getDb } from '~/lib/db'
import { userCompanies, companies } from '~/lib/auth-schema'
import { eq, and, asc } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' })
  }

  const db = getDb()

  // Get all company assignments for this user
  const assignments = await db
    .select({
      userId: userCompanies.userId,
      companyId: userCompanies.companyId,
      companyName: companies.name,
      companyDomain: companies.domain,
      isActive: companies.isActive,
      assignedAt: userCompanies.assignedAt,
    })
    .from(userCompanies)
    .leftJoin(companies, eq(userCompanies.companyId, companies.id))
    .where(eq(userCompanies.userId, user.id))
    .orderBy(asc(companies.name))

  return assignments.map(a => ({
    userId: a.userId,
    companyId: a.companyId,
    companyName: a.companyName || 'Unknown',
    companyDomain: a.companyDomain,
    isActive: a.isActive ?? false,
    assignedAt: a.assignedAt.toISOString(),
  }))
})
