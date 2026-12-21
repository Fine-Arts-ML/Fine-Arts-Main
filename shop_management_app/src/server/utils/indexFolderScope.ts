/**
 * Shared folder-scope resolver for the RAG index list endpoints.
 *
 * The admin chooses which folders the tooling reads from, under
 * App Settings -> Browse. That choice is stored in `bre_index_config` under the
 * key 'selected_index_path' as FRONTEND paths:
 *
 *     { "folders": [ { "path": "/Tom/Bre/Artwork", "storageId": 1 }, ... ] }
 *
 * `oc_filecache.path` uses the INTERNAL convention instead, where the leading
 * /{userId} segment becomes 'files':
 *
 *     /Tom/Bre/Artwork  ->  files/Bre/Artwork
 *
 * This mapping mirrors convertToFrontendPath() in server/utils/directoryScanner.ts.
 *
 * WHY THIS IS SHARED
 * Three list endpoints (files-with-tags, captions-list, descriptions-list) need the
 * identical scope. It previously existed only in files-with-tags, so the other two
 * leaked every image in the whole instance — including Nextcloud's internal
 * `appdata_*` avatars. Deriving it in one place keeps them consistent.
 */

import { db } from '~/lib/db'
import { sql } from 'drizzle-orm'

export interface ConfiguredFolder {
  /** FRONTEND path, e.g. '/Tom/Bre/Artwork'. */
  path?: string
  storageId?: number
  displayName?: string
}

/**
 * Convert a FRONTEND path to the INTERNAL oc_filecache.path prefix.
 * Exported for tests/reuse; the leading /{userId} segment is dropped.
 */
export function frontendToInternalPrefix(frontendPath: string): string {
  const parts = (frontendPath || '').split('/').filter(Boolean)
  if (parts.length === 0) return 'files'
  const subPath = parts.slice(1).join('/')
  return subPath ? `files/${subPath}` : 'files'
}

/**
 * Read the configured folders and return internal path prefixes.
 *
 * Returns [] when nothing is configured or the config cannot be read. Callers
 * should then FAIL OPEN (apply no path restriction) rather than return zero rows —
 * an unconfigured instance must still be usable.
 */
export async function loadConfiguredFolderPrefixes(): Promise<string[]> {
  try {
    const result = await db.execute(sql`
      SELECT config_value FROM bre_index_config WHERE config_key = 'selected_index_path' LIMIT 1
    `)
    const raw = (result as any).rows?.[0]?.config_value
    if (!raw) return []

    const config = typeof raw === 'string' ? JSON.parse(raw) : raw
    const folders: ConfiguredFolder[] = Array.isArray(config?.folders) ? config.folders : []

    const prefixes = folders
      .map(f => frontendToInternalPrefix((f?.path || '').trim()))
      .filter(Boolean)

    return Array.from(new Set(prefixes))
  } catch (error) {
    console.warn('[indexFolderScope] Could not read configured folders; caller should fail open:', error)
    return []
  }
}

/**
 * NOTE ON appdata_: Nextcloud stores user avatars under
 * `appdata_<instance>/avatar/...`. Those are genuine image rows in oc_filecache, so
 * a naive "all images" listing shows them as files named avatar.png, avatar-dark.512.png
 * etc. Restricting to the configured folders excludes them automatically — which is
 * why every list endpoint should apply loadConfiguredFolderPrefixes() rather than
 * trying to blacklist appdata by name.
 */