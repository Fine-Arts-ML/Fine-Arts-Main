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
 * Several list endpoints need the identical scope. It previously existed only in
 * files-with-tags, so the other two leaked every image in the whole instance —
 * including Nextcloud's internal `appdata_*` avatars. Deriving it in one place
 * keeps them consistent.
 *
 * TWO CONSUMERS, TWO FAILURE MODES (added 2026-12-22)
 * - The tag-manager tabs use loadConfiguredFolderPrefixes() and FAIL OPEN: no
 *   folders configured means no path restriction, so a fresh instance is usable.
 * - The file-browser surfaces (/files, /linked-files) use loadConfiguredFolderScopes()
 *   and FAIL CLOSED: an empty scope means "show nothing and point the operator at
 *   App Settings -> Browse". Their job is to present sellable artwork, so guessing
 *   a wider set is worse than showing an empty state.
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
 * A configured folder resolved to what oc_filecache actually stores.
 *
 * `storageId` matters: a folder is NOT just a path. oc_filecache.storage is a
 * bigint foreign key to oc_storages.numeric_id, and several storages can hold a
 * folder with the same name. Matching on path alone could resolve a configured
 * folder against the wrong storage.
 */
export interface FolderScope {
  /** INTERNAL path prefix, e.g. 'files/Bre/Artwork'. */
  prefix: string
  /** oc_filecache.storage value, or null when the config omitted it. */
  storageId: number | null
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
 * Read the raw configured folders, deduplicated by (prefix, storageId).
 * Returns [] when nothing is configured or the config cannot be read.
 */
async function readConfiguredFolders(): Promise<ConfiguredFolder[]> {
  try {
    const result = await db.execute(sql`
      SELECT config_value FROM bre_index_config WHERE config_key = 'selected_index_path' LIMIT 1
    `)
    const raw = (result as any).rows?.[0]?.config_value
    if (!raw) return []

    const config = typeof raw === 'string' ? JSON.parse(raw) : raw
    const folders: ConfiguredFolder[] = Array.isArray(config?.folders) ? config.folders : []
    return folders
  } catch (error) {
    console.warn('[indexFolderScope] Could not read configured folders:', error)
    return []
  }
}

/**
 * Read the configured folders and return internal path prefixes.
 *
 * Returns [] when nothing is configured or the config cannot be read. Callers
 * should then FAIL OPEN (apply no path restriction) rather than return zero rows —
 * an unconfigured instance must still be usable.
 *
 * NOTE: this drops the storageId. Use loadConfiguredFolderScopes() when the
 * caller needs to match on storage as well as path.
 */
export async function loadConfiguredFolderPrefixes(): Promise<string[]> {
  const folders = await readConfiguredFolders()
  const prefixes = folders
    .map(f => frontendToInternalPrefix((f?.path || '').trim()))
    .filter(Boolean)

  return Array.from(new Set(prefixes))
}

/**
 * Read the configured folders and return path prefixes paired with their storage.
 *
 * An entry with `storageId: null` means the config did not record one; callers
 * must then match on path only (older configs saved before storageId existed).
 */
export async function loadConfiguredFolderScopes(): Promise<FolderScope[]> {
  const folders = await readConfiguredFolders()

  const scopes: FolderScope[] = []
  const seen = new Set<string>()

  for (const folder of folders) {
    const prefix = frontendToInternalPrefix((folder?.path || '').trim())
    if (!prefix) continue

    const rawStorageId = (folder as any)?.storageId
    const storageId =
      typeof rawStorageId === 'number' && Number.isFinite(rawStorageId) ? rawStorageId : null

    const key = `${prefix}::${storageId ?? 'null'}`
    if (seen.has(key)) continue
    seen.add(key)

    scopes.push({ prefix, storageId })
  }

  return scopes
}

/**
 * Build a drizzle WHERE fragment restricting oc_filecache to the given scopes.
 *
 * Each scope becomes `(path LIKE 'prefix/%' [AND storage = id])`; the group is
 * OR-ed together. `oc_filecache` must NOT be aliased in the surrounding query —
 * these fragments are built from drizzle column objects, which always emit the
 * fully-qualified name "oc_filecache"."path". Aliasing the table causes:
 *     invalid reference to FROM-clause entry for table "oc_filecache"
 *
 * Returns null when there are no scopes, so the caller decides whether that
 * means "no restriction" (fail open) or "nothing" (fail closed).
 */
export function buildFolderScopeClause(scopes: FolderScope[]) {
  if (scopes.length === 0) return null

  const parts = scopes.map(scope => {
    const pathCondition = sql`${sql.identifier('path')} LIKE ${scope.prefix + '/%'}`
    if (scope.storageId === null) return sql`(${pathCondition})`
    return sql`(${pathCondition} AND ${sql.identifier('storage')} = ${scope.storageId})`
  })

  return sql`(${sql.join(parts, sql` OR `)})`
}

/**
 * Build the shared "is this a real picture?" predicate.
 *
 * Four exclusions, all necessary and all verified against the live database:
 *   1. image mimetype only  — drops folders, documents, spreadsheets
 *   2. no dotfiles          — .DS_Store and friends are genuine image-ish rows
 *   3. no files_versions/   — Nextcloud keeps duplicate snapshot rows here (541 of
 *                             them on this instance), which would appear as phantom
 *                             "files" with their own fileids
 *   4. no files_trashbin/   — deleted files are still in oc_filecache
 *
 * NOTE ON appdata_: Nextcloud stores user avatars under
 * `appdata_<instance>/avatar/...`. Those are genuine image rows in oc_filecache, so
 * a naive "all images" listing shows them as files named avatar.png,
 * avatar-dark.512.png etc. The folder scope excludes them; this predicate does not,
 * which is why both are needed.
 */
export function buildPicturePredicate() {
  return sql`
    ${sql.identifier('name')} NOT LIKE '.%'
    AND ${sql.identifier('mimetype')} IN (SELECT id FROM oc_mimetypes WHERE mimetype LIKE 'image/%')
    AND ${sql.identifier('path')} NOT LIKE 'files_versions/%'
    AND ${sql.identifier('path')} NOT LIKE '%files_trashbin/%'
  `
}

/**
 * Convenience for the file-browser surfaces: picture predicate AND folder scope,
 * FAILING CLOSED. Returns null when no folders are configured, which callers must
 * render as an empty result set rather than ignoring the restriction.
 */
export async function buildFileBrowserScopeClause() {
  const scopes = await loadConfiguredFolderScopes()
  const scopeClause = buildFolderScopeClause(scopes)
  if (!scopeClause) return null

  return sql`(${buildPicturePredicate()} AND ${scopeClause})`
}
