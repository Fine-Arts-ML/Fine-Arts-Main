// Deactivate a company (admin only)
import { getDb } from '~/lib/db'
import { companies } from '~/lib/auth-schema'
import { eq } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const id = parseInt(getRouterParam(event, 'id') || '0', 10)
  if (!id || isNaN(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid company ID is required' })
  }

  const db = getDb()

  // Check if company exists
  const existing = await db
    .select()
    .from(companies)
    .where(eq(companies.id, id))
    .limit(1)

  if (existing.length === 0) {
    throw createError({ statusCode: 404, statusMessage: 'Company not found' })
  }

  // Soft delete: set isActive to false instead of hard delete
  // This preserves annotation threads (they reference company_id with ON DELETE SET NULL)
  await db
    .update(companies)
    .set({ isActive: false })
    .where(eq(companies.id, id))

  return { success: true, message: 'Company deactivated' }
})
