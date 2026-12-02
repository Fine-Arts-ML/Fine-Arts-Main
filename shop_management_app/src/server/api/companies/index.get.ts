// List all companies (admin only)
import { getDb } from '~/lib/db'
import { companies } from '~/lib/auth-schema'
import { sql } from 'drizzle-orm'

export default defineEventHandler(async (event) => {
  const user = event.context.user as { role: string } | null
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const db = getDb()

  // Fetch all companies with member count
  const result = await db
    .select({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      emailRegex: companies.emailRegex,
      isActive: companies.isActive,
      createdAt: companies.createdAt,
      memberCount: sql<number>`(
        SELECT COUNT(*)::integer FROM bre_user_companies WHERE company_id = bre_companies.id
      )`,
    })
    .from(companies)
    .orderBy(companies.name)

  return result.map(row => ({
    id: row.id,
    name: row.name,
    domain: row.domain,
    emailRegex: row.emailRegex,
    isActive: row.isActive,
    createdAt: row.createdAt.toISOString(),
    memberCount: parseInt(String(row.memberCount || 0), 10),
  }))
})
