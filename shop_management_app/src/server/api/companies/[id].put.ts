// Update a company (admin only)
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

  const body = await readBody(event)
  const { name, domain, emailRegex, isActive } = body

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

  const updateData: any = {}
  if (name !== undefined) updateData.name = name.trim()
  if (domain !== undefined) updateData.domain = domain?.trim() || null
  if (emailRegex !== undefined) updateData.emailRegex = emailRegex?.trim() || null
  if (isActive !== undefined) updateData.isActive = Boolean(isActive)

  if (Object.keys(updateData).length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'No valid fields to update' })
  }

  const [updatedCompany] = await db
    .update(companies)
    .set(updateData)
    .where(eq(companies.id, id))
    .returning({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      emailRegex: companies.emailRegex,
      isActive: companies.isActive,
      updatedAt: companies.updatedAt,
    })

  return {
    id: updatedCompany.id,
    name: updatedCompany.name,
    domain: updatedCompany.domain,
    emailRegex: updatedCompany.emailRegex,
    isActive: updatedCompany.isActive,
    updatedAt: updatedCompany.updatedAt.toISOString(),
  }
})
