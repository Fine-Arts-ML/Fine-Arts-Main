// Create a new company (admin only)
import { getDb } from '~/lib/db'
import { companies } from '~/lib/auth-schema'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const body = await readBody(event)
  const { name, domain, emailRegex } = body

  if (!name || name.trim().length === 0) {
    throw createError({ statusCode: 400, statusMessage: 'Company name is required' })
  }

  const db = getDb()

  const [newCompany] = await db
    .insert(companies)
    .values({
      name: name.trim(),
      domain: domain?.trim() || null,
      emailRegex: emailRegex?.trim() || null,
    })
    .returning({
      id: companies.id,
      name: companies.name,
      domain: companies.domain,
      emailRegex: companies.emailRegex,
      isActive: companies.isActive,
      createdAt: companies.createdAt,
    })

  return {
    id: newCompany.id,
    name: newCompany.name,
    domain: newCompany.domain,
    emailRegex: newCompany.emailRegex,
    isActive: newCompany.isActive,
    createdAt: newCompany.createdAt.toISOString(),
  }
})
