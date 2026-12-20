// Remove a user from a company (admin only)
import { getDb } from '~/lib/db'
import { userCompanies } from '~/lib/auth-schema'
import { and, eq } from 'drizzle-orm'

export default defineEventHandler(async (event: any) => {
  const user = event.context.user
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const targetUserId = parseInt(getRouterParam(event, 'id') || '0', 10)
  if (!targetUserId || isNaN(targetUserId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid user ID is required' })
  }

  // Accept companyId from query params or body
  let companyId = getQuery(event)?.companyId
  if (!companyId) {
    try {
      const body = await readBody(event)
      companyId = body?.companyId
    } catch {}
  }

  if (!companyId || isNaN(companyId)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid company ID is required' })
  }

  const db = getDb()

  const result = await db
    .delete(userCompanies)
    .where(
      and(
        eq(userCompanies.userId, targetUserId),
        eq(userCompanies.companyId, parseInt(companyId, 10))
      )
    )

  return {
    success: result[0]?.rowCount > 0 || (result as any).rowCount > 0,
    message: (result as any).rowCount > 0
      ? 'User removed from company'
      : 'User was not assigned to this company',
  }
})
