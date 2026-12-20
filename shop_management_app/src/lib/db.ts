// Database connection utility using PostgreSQL with Drizzle ORM
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import * as mainSchema from './schema'
import * as authSchema from './auth-schema'
import * as nextcloudSchema from './nextcloud-schema'
import * as gallerySchema from './gallery-schema'

let pool: Pool | null = null

export function getDb() {
  if (!pool) {
    const dbHost = process.env.DB_HOST || 'localhost'
    const dbPort = Number(process.env.DB_PORT) || 5432
    const dbName = process.env.DB_NAME || 'shop_management'
    const dbUser = process.env.DB_USER || 'postgres'
    const dbPassword = process.env.DB_PASSWORD || 'postgres'

    pool = new Pool({
      host: dbHost,
      port: dbPort,
      database: dbName,
      user: dbUser,
      password: dbPassword,
      // Explicit pool configuration (see code-audit-report.md §2.2):
      // bounded connections + timeouts prevent connection churn/exhaustion.
      max: Number(process.env.DB_POOL_MAX) || 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
    })
  }
  return drizzle(pool, { schema: { ...mainSchema, ...authSchema, ...nextcloudSchema, ...gallerySchema } })
}

export const db = getDb()
