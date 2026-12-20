// Get company details by ID (admin only)
import { getCompanyById, getCompanyMemberCount } from '~/server/utils/auth'

export default defineEventHandler(async (event) => {
  const user = event.context.user
  if (!user || user.role !== 'admin') {
    throw createError({ statusCode: 403, statusMessage: 'Admin access required' })
  }

  const id = parseInt(getRouterParam(event, 'id') || '0', 10)
  if (!id || isNaN(id)) {
    throw createError({ statusCode: 400, statusMessage: 'Valid company ID is required' })
  }

  const company = await getCompanyById(id)
  if (!company) {
    throw createError({ statusCode: 404, statusMessage: 'Company not found' })
  }

  const memberCount = await getCompanyMemberCount(id)

  return {
    id: company.id,
    name: company.name,
    domain: company.domain,
    emailRegex: company.emailRegex,
    isActive: company.isActive,
    memberCount,
    createdAt: company.createdAt.toISOString(),
    updatedAt: company.updatedAt.toISOString(),
  }
})
