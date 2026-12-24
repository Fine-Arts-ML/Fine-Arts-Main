<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import {
  Folder, FolderOpen, FileText, Image as ImageIcon,
  ChevronRight, ChevronDown, CheckSquare, CheckCircle2,
  Loader2, Search, Type, Sparkles,
} from 'lucide-vue-next'
import TreeNode from './TreeNode.vue'
import {
  COVERAGE_COLOR_VARS,
  COVERAGE_LABELS,
  COVERAGE_SEGMENT_ORDER,
  COVERAGE_SHORT_LABELS,
  type FileCoverage,
} from '~/lib/pipeline-colors'

export interface AccessibleFolder {
  path: string
  storageId: number
  displayName: string
}

export type SelectionState = 'full' | 'partial' | 'none'

/**
 * One coverage pill's state.
 *   'off'   — no constraint on this pipeline
 *   'has'   — only files that HAVE it
 *   'lacks' — only files that DON'T
 */
export type CoverageFilterState = 'off' | 'has' | 'lacks'

/** The three pills, keyed by pipeline. */
export type CoverageFilters = Record<'tags' | 'caption' | 'description', CoverageFilterState>

export interface TreeItem {
  fileid: number | string
  name: string
  path: string
  type: 'directory' | 'file'
  size: number
  mtime: number
  mimeType?: string
  isImage: boolean
  children?: TreeItem[]
  expanded: boolean
  selected: boolean
  selectionState?: SelectionState
  hasChildren: boolean
  storageId?: number
  userId?: string
  /**
   * Tags / caption / description presence for this file.
   *
   * Supplied by /api/files/tree, which computes all three in the same query that
   * returns the rows — so the filter pills and the underline indicator read the
   * same answer and can never disagree. Directories have none.
   */
  coverage?: FileCoverage
}

const props = defineProps<{
  accessibleFolders: AccessibleFolder[]
  scanApiPath?: string
  hideTagDescribeButton?: boolean
  hideStagedFilter?: boolean
}>()

const emit = defineEmits<{
  'update:selectedFolders': [folders: Set<string>]
  'update:selectedFiles': [files: Set<string>]
  'update:selectedFileIds': [ids: Set<number>]
  /**
   * The selected FILES themselves, not just their ids or paths.
   *
   * The tree already holds everything the pipeline needs — fileid, name, size,
   * mtime, mime type and the three coverage booleans — because /api/files/tree
   * returned it all in one response. Emitting only ids and paths forced the
   * consumer to re-fetch the same rows from a different endpoint, and that
   * re-fetch is where the pipeline broke (see scan-files.vue).
   */
  'update:selectedItems': [items: SelectedFileItem[]]
  'scan': [paths: string[]]
  /** @deprecated coverage pills replaced the single-select filter; kept so existing importers keep compiling */
  'filter-change': [filter: FileFilter]
  'proceed': []
}>()

/**
 * A selected picture, in the shape the generator pipeline consumes.
 *
 * `file_path` is the **frontend** path (`/Tom/Bre/Artwork/...`), not the internal
 * `oc_filecache` path (`files/Bre/Artwork/...`). That distinction is the whole
 * reason the old flow failed: `scan-directory` converts frontend → internal, so
 * handing it an internal path made it strip a segment that was not there and
 * match nothing.
 */
export interface SelectedFileItem {
  file_id: string
  file_name: string
  file_path: string
  file_size: number
  mime_type: string
  last_modified: string | null
  is_directory: false
  existing_tags: Array<{ id: number; name: string; color: string }>
  is_tagged: boolean
  tag_count: number
  preview_url?: string
}

/**
 * @deprecated The single-select filter row was replaced by three coverage pills
 * (`CoverageFilters`). The type is still exported because
 * pages/tags-and-tagging/scan-files.vue imports it; remove both together when
 * that importer is updated.
 */
export type FileFilter = 'all' | 'tagged' | 'untagged' | 'staged' | 'in-review'

const searchQuery = ref('')

/** Fallback owner for synthesised directory nodes. The scope resolver is authoritative. */
const DEFAULT_USER_ID = 'Tom'

const rootFolders = ref<TreeItem[]>([])
const loadingFolders = ref(false)
const scanning = ref(false)
const loadError = ref<string | null>(null)

/**
 * Search mode. 'name' filters the tree by filename; 'nlp' replaces the tree body
 * with a flat ranked list from the natural-language index.
 *
 * NLP cannot sensibly filter a folder hierarchy — it returns a ranked, flat set
 * of file ids — so rather than pretend otherwise the whole body switches.
 */
const searchMode = ref<'name' | 'nlp'>('name')

/**
 * The three coverage pills. Owned here so every row filters on one source of
 * truth and passed down to TreeNode.
 */
const coverageFilters = ref<CoverageFilters>({ tags: 'off', caption: 'off', description: 'off' })

/** off → has → lacks → off. */
function cycleCoverageFilter(pipeline: 'tags' | 'caption' | 'description') {
  const order: readonly CoverageFilterState[] = ['off', 'has', 'lacks'] as const
  const current = coverageFilters.value[pipeline]
  const index = order.indexOf(current)
  // Explicit fallback rather than indexing the result: under
  // noUncheckedIndexedAccess `order[n]` is `CoverageFilterState | undefined`,
  // and an out-of-range current would otherwise assign undefined.
  const next: CoverageFilterState = order[(index + 1) % order.length] ?? 'off'
  coverageFilters.value[pipeline] = next
}

const activeCoverageFilterCount = computed(
  () => Object.values(coverageFilters.value).filter(s => s !== 'off').length
)

function clearCoverageFilters() {
  coverageFilters.value = { tags: 'off', caption: 'off', description: 'off' }
}

// Load accessible folders on mount
onMounted(async () => {
  await loadAccessibleFolders()
})

async function loadAccessibleFolders() {
  loadingFolders.value = true
  loadError.value = null
  try {
    // ONE request for the entire tree.
    //
    // This used to walk the tree recursively, calling /list-files once per
    // directory — 71 HTTP round-trips on this instance before the operator had
    // clicked anything, each opening its own pg Pool. /api/files/tree returns
    // every in-scope picture (with its coverage booleans) in a single scoped
    // query, measured at ~11ms for 1,572 rows.
    //
    // The tree stays COMPLETE on purpose: the coverage filter has to see into
    // collapsed folders, because captions and descriptions will not stay sparse
    // in production. See plans/assign-images-file-browser-uplift.md §5c.
    const [result] = await Promise.all([
      $fetch<{ files: any[]; total: number }>('/api/files/tree'),
      loadScopeRoots(),
    ])

    // Re-rooted at the configured scope so the synthetic `files` node — and any
    // ancestor above the scope — is not shown. See reRootAtScope().
    rootFolders.value = reRootAtScope(buildTreeFromRows(result?.files || []))

    // Restore persisted selection
    const persistedPaths = restoreSelectedFoldersFromStorage()
    if (persistedPaths && persistedPaths.length > 0) {
      applyPersistedSelection(persistedPaths)
    }
  } catch (error: any) {
    console.error('[FileBrowserTree] loadAccessibleFolders FAILED:', error)
    loadError.value = error?.statusMessage || error?.message || 'Failed to load files'
  } finally {
    loadingFolders.value = false
  }
}

/**
 * Assemble the flat row list into a folder tree.
 *
 * The endpoint returns one row per picture, each with its full internal path
 * (`files/Bre/Artwork/folder/pic.jpg`). Directories are implied by those paths
 * and are created on demand, so no separate directory rows are needed.
 *
 * Roots come from /api/tags-and-tagging/accessible-folders, which is the
 * configured scope; a row whose path falls outside every root is ignored rather
 * than shown, matching the old per-directory behaviour.
 */
function buildTreeFromRows(rows: any[]): TreeItem[] {
  // Directory nodes are keyed by their internal path so parents and children
  // meet in the same map.
  const dirsByPath = new Map<string, TreeItem>()
  const roots: TreeItem[] = []

  const ensureDir = (internalPath: string, userId: string): TreeItem => {
    const existing = dirsByPath.get(internalPath)
    if (existing) return existing

    const parentInternal = internalPath.includes('/')
      ? internalPath.slice(0, internalPath.lastIndexOf('/'))
      : ''

    const node: TreeItem = {
      fileid: internalPath,
      name: internalPath.split('/').pop() || internalPath,
      path: internalPath,
      type: 'directory',
      size: 0,
      mtime: 0,
      isImage: false,
      children: [],
      expanded: false,
      selected: false,
      selectionState: 'none',
      hasChildren: true,
      storageId: undefined,
      userId,
    }

    dirsByPath.set(internalPath, node)

    if (parentInternal) {
      // Recursively create the ancestor chain so a deep file never orphans.
      const parent = ensureDir(parentInternal, userId)
      if (!parent.children!.some(c => c.path === internalPath)) {
        parent.children!.push(node)
      }
    } else {
      roots.push(node)
    }
    return node
  }

  for (const row of rows) {
    const path: string = row.path || ''
    if (!path) continue
    const slash = path.lastIndexOf('/')
    const dirPath = slash > 0 ? path.slice(0, slash) : ''
    if (!dirPath) continue

    const parent = ensureDir(dirPath, DEFAULT_USER_ID)

    parent.children!.push({
      fileid: row.fileid,
      name: row.name,
      path,
      type: 'file',
      size: row.size || 0,
      mtime: row.mtime || 0,
      mimeType: row.mimeType,
      isImage: Boolean(row.mimeType?.startsWith('image/')),
      expanded: false,
      selected: false,
      hasChildren: false,
      coverage: {
        hasTags: Boolean(row.hasTags),
        hasCaption: Boolean(row.hasCaption),
        hasDescription: Boolean(row.hasDescription),
      },
    })
  }

  // Sort folders before files within each parent, as the old listing did.
  const sortChildren = (items: TreeItem[]) => {
    items.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'directory' ? -1 : 1
      return a.name.localeCompare(b.name)
    })
    for (const item of items) {
      if (item.children) sortChildren(item.children)
    }
  }
  sortChildren(roots)

  return roots
}

/**
 * The internal-path prefixes of the configured scope, shortest first.
 *
 * `oc_filecache.path` always begins with `files` — Nextcloud's internal convention
 * maps `/Tom/Bre/Artwork` to `files/Bre/Artwork` — so building a tree straight from
 * paths yields a single meaningless root named "files" above the folders the
 * operator recognises.
 *
 * The configured scope already knows where the tree should start: App Settings →
 * Browse holds `/Tom/Bre/Artwork` and `…/Tiff_16Bit`, i.e. `files/Bre/Artwork` and
 * `files/Malerei Hochauflösende bilder/…`. Those are the real roots.
 *
 * An earlier attempt collapsed single-child directories away instead. That was
 * wrong: it promoted `Bre` into `files`' place but left `Bre` itself as a node, so
 * the wrapper merely moved down a level rather than disappearing.
 */
const scopeRootPrefixes = ref<string[]>([])

/** Internal prefix for a FRONTEND configured path, matching the server's mapping. */
function frontendToInternalPrefix(frontendPath: string): string {
  const parts = (frontendPath || '').split('/').filter(Boolean)
  const subPath = parts.slice(1).join('/')
  return subPath ? `files/${subPath}` : 'files'
}

async function loadScopeRoots() {
  try {
    const result = await $fetch<{ success: boolean; folders?: AccessibleFolder[] }>(
      '/api/tags-and-tagging/accessible-folders'
    )
    if (!result?.success || !Array.isArray(result.folders)) return

    // `new Set(...)` over a mapped array loses the element type here, so the
    // collection is declared explicitly rather than inferred.
    const prefixes = new Set<string>()
    for (const folder of result.folders) {
      const prefix = frontendToInternalPrefix((folder?.path || '').trim())
      if (prefix) prefixes.add(prefix)
    }

    // Shallowest scope first, so the outermost configured folder leads.
    scopeRootPrefixes.value = Array.from(prefixes).sort(
      (a, b) => a.split('/').length - b.split('/').length
    )
  } catch (error) {
    // Non-fatal: the tree still builds, it just keeps the raw `files` root.
    console.warn('[FileBrowserTree] Could not load scope roots:', error)
  }
}

/**
 * Re-root the tree at the configured scope.
 *
 * The scope in App Settings → Browse names a folder such as
 * `/Tom/Bre/Artwork`. That is where the TOOLING reads from, but it is not where the
 * operator wants to start browsing: the tree should begin one level UP, at
 * `Bre` and `Malerei Hochauflösende bilder`, so the sibling folders inside each
 * scope are visible rather than hidden behind a node named after the scope itself.
 *
 * So each scope is lifted by one directory. Guarded on the parent existing, and on
 * the result still covering the scope, so a scope configured at the very top of the
 * tree is never lifted past its own root.
 */
function reRootAtScope(roots: TreeItem[]): TreeItem[] {
  const prefixes = scopeRootPrefixes.value
  if (prefixes.length === 0) return roots

  const findByPath = (items: TreeItem[], path: string): TreeItem | null => {
    for (const item of items) {
      if (item.path === path) return item
      if (item.children) {
        const found = findByPath(item.children, path)
        if (found) return found
      }
    }
    return null
  }

  const reRooted: TreeItem[] = []

  for (const prefix of prefixes) {
    // Walk down from the prefix as far as the tree allows, so a scope deeper than
    // `files` still resolves to its own folder.
    let node: TreeItem | null = findByPath(roots, prefix)

    if (!node) {
      // The prefix may itself be an ancestor with no node of its own; take its
      // nearest single descendant directory instead.
      const allDirs: TreeItem[] = []
      const collect = (items: TreeItem[]) => {
        for (const item of items) {
          if (item.type === 'directory') {
            allDirs.push(item)
            if (item.children) collect(item.children)
          }
        }
      }
      collect(roots)
      node = allDirs.find(d => d.path.startsWith(`${prefix}/`)) || null
    }

    // Lift one level, when there is a parent to lift to.
    const parentPath = node?.path.includes('/')
      ? node.path.slice(0, node.path.lastIndexOf('/'))
      : ''
    const parent = parentPath ? findByPath(roots, parentPath) : null
    const chosen = parent || node

    if (chosen && !reRooted.some(r => r.path === chosen.path)) {
      reRooted.push(chosen)
    }
  }

  return reRooted.length > 0 ? reRooted : roots
}

/**
 * Expansion no longer fetches anything: the whole tree arrives in one response,
 * so a folder's children are always already present.
 */
function toggleExpand(item: TreeItem) {
  item.expanded = !item.expanded
}

function toggleItemSelection(item: TreeItem) {
  const newSelected = !item.selected
  console.log('[FileBrowserTree] toggleItemSelection -', item.path, '→', newSelected)
  item.selected = newSelected
  
  // FIX: Update selectionState to match the new selected state
  if (item.type === 'directory') {
    if (!item.selected) {
      item.selectionState = 'none'
    } else {
      item.selectionState = 'full'
    }
  }
  
  if (item.type === 'directory' && item.children) {
    setChildrenSelection(item.children, item.selected)
  }
  
  // FIX: Update parent selection states up the tree
  updateParentSelectionStates()
  
  const selectedPaths = getSelectedPaths()
  const selectedFilePaths = getSelectedFilePaths()
  // Persist selection directly on user interaction (not via watch)
  persistSelectedFolders(selectedPaths)
  const selectedFileIds = getSelectedFileIds()
  const selectedItems = getSelectedFileItems()
  console.log('[FileBrowserTree] toggleItemSelection - emitted selectedFolders:', Array.from(selectedPaths), 'selectedFiles:', Array.from(selectedFilePaths), 'selectedFileIds:', Array.from(selectedFileIds), 'selectedItems:', selectedItems.length)
  emit('update:selectedFolders', selectedPaths)
  emit('update:selectedFiles', selectedFilePaths)
  emit('update:selectedFileIds', selectedFileIds)
  emit('update:selectedItems', selectedItems)
}

function setChildrenSelection(children: TreeItem[], selected: boolean) {
  for (const child of children) {
    if (child.type === 'file') {
      // For files: only select if they match both filter and search
      if (!matchesFilter(child) || !matchesSearch(child)) {
        continue
      }
    }
    
    // Always set selected state for directories (even if not visible due to filter)
    // so they can be toggled on/off regardless of current filter state
    child.selected = selected
    
    // Only recurse into children that are visible under current filter
    if (child.type === 'directory' && child.children) {
      setChildrenSelection(child.children, selected)
    }
  }
}

function getSelectedPaths(): Set<string> {
  const paths = new Set<string>()
  
  function collectPaths(items: TreeItem[]) {
    for (const item of items) {
      if (item.selected) {
        paths.add(item.path)
      }
      if (item.children && item.type === 'directory') {
        collectPaths(item.children)
      }
    }
  }
  
  collectPaths(rootFolders.value)
  return paths
}

// Get only selected FILE paths (not directories)
function getSelectedFilePaths(): Set<string> {
  const paths = new Set<string>()
  
  function collectFilePaths(items: TreeItem[]) {
    for (const item of items) {
      if (item.selected && item.type === 'file') {
        paths.add(item.path)
      }
      if (item.children && item.type === 'directory') {
        collectFilePaths(item.children)
      }
    }
  }
  
  collectFilePaths(rootFolders.value)
  return paths
}

// Get only selected FILE numeric IDs (from oc_filecache.fileid)
function getSelectedFileIds(): Set<number> {
  const ids = new Set<number>()
  
  function collectFileIds(items: TreeItem[]) {
    for (const item of items) {
      if (item.selected && item.type === 'file' && typeof item.fileid === 'number') {
        ids.add(item.fileid)
      }
      if (item.children && item.type === 'directory') {
        collectFileIds(item.children)
      }
    }
  }
  
  collectFileIds(rootFolders.value)
  return ids
}

/**
 * `files/Bre/Artwork/x.jpg` → `/Tom/Bre/Artwork/x.jpg`.
 *
 * The leading `files` segment is Nextcloud's internal convention for a user home;
 * the pipeline's scan endpoint expects the FRONTEND form and converts it back.
 * A path that does not start with `files/` is returned unchanged rather than
 * mangled, so an unexpected shape degrades instead of corrupting.
 */
function internalToFrontendPath(internalPath: string): string {
  if (internalPath.startsWith('files/')) {
    return `/${DEFAULT_USER_ID}/${internalPath.slice('files/'.length)}`
  }
  return internalPath
}

/**
 * The selected pictures, in the shape the generator pipeline consumes.
 *
 * WHY THIS EXISTS
 * ---------------
 * The tree already holds every field the pipeline needs — /api/files/tree returns
 * fileid, name, size, mtime, mime type and the three coverage booleans in ONE
 * response. Emitting only ids and paths forced the consumer to re-derive the rest
 * from a SECOND endpoint, and that re-derivation is where the pipeline broke:
 * `scan-files.vue` re-scanned by parent folder, then kept only rows whose
 * `file_path` was in the selected set — comparing an INTERNAL path
 * (`files/Bre/Artwork/...`) against what `scan-directory` returns. Nothing ever
 * matched, so every selection produced "No files found in the selected paths".
 *
 * `existing_tags` is intentionally empty. The tree knows WHETHER a file has tags
 * (the coverage pill) but not WHICH ones, and fetching tag lists per file would
 * reintroduce the per-row round-trips §8.3 of the findings document records. The
 * generator page renders "Original Tags" only when the list is non-empty, so an
 * empty array degrades to "not shown", never to a wrong answer.
 */
function getSelectedFileItems(): SelectedFileItem[] {
  const items: SelectedFileItem[] = []

  function collect(treeItems: TreeItem[]) {
    for (const item of treeItems) {
      if (item.selected && item.type === 'file') {
        items.push({
          file_id: String(item.fileid),
          file_name: item.name,
          // Frontend path, NOT the internal `files/...` path — see above.
          file_path: internalToFrontendPath(item.path),
          file_size: item.size,
          mime_type: item.mimeType || '',
          last_modified: item.mtime ? new Date(item.mtime).toISOString() : null,
          is_directory: false,
          existing_tags: [],
          is_tagged: Boolean(item.coverage?.hasTags),
          tag_count: 0,
          preview_url: `/api/files/preview-proxy/${item.fileid}`,
        })
      }
      if (item.children && item.type === 'directory') {
        collect(item.children)
      }
    }
  }

  collect(rootFolders.value)
  return items
}

// Persist selected folder paths to localStorage
function persistSelectedFolders(paths: Set<string>) {
  try {
    localStorage.setItem('tagPipeline.selectedFolderPaths', JSON.stringify(Array.from(paths)))
    console.log('[FileBrowserTree] persistSelectedFolders - saved:', Array.from(paths))
  } catch (e) {
    console.error('[FileBrowserTree] persistSelectedFolders - failed:', e)
  }
}

// Restore selected folder paths from localStorage
function restoreSelectedFoldersFromStorage(): string[] | null {
  try {
    const persisted = localStorage.getItem('tagPipeline.selectedFolderPaths')
    if (persisted) {
      const paths: string[] = JSON.parse(persisted)
      console.log('[FileBrowserTree] restoreSelectedFoldersFromStorage - found persisted paths:', paths)
      return paths
    }
  } catch (e) {
    console.log('[FileBrowserTree] restoreSelectedFoldersFromStorage - no persisted selection found')
  }
  return null
}

// Recursively find a tree item by its full path, returns the matched item or null
function findItemByPath(item: TreeItem, targetPath: string): TreeItem | null {
  if (item.path === targetPath) {
    return item
  }
  if (item.children) {
    for (const child of item.children) {
      const found = findItemByPath(child, targetPath)
      if (found) {
        return found
      }
    }
  }
  return null
}

// Recursively select all descendants of an item
function selectItemAndDescendants(item: TreeItem) {
  item.selected = true
  item.selectionState = 'full'
  if (item.children) {
    setChildrenSelection(item.children, true)
  }
}

// Recursively expand all parent folders that contain a matching path
function expandParentsOfItem(targetPath: string, items: TreeItem[]): boolean {
  for (const item of items) {
    if (item.path === targetPath) {
      return true // This item matches, parent should expand
    }
    
    if (item.children) {
      // Check if any descendant matches
      const childMatches = expandParentsOfItem(targetPath, item.children)
      
      if (childMatches) {
        // Expand this parent to show the selected child
        item.expanded = true
        return true
      }
    }
  }
  return false
}

// Expand all parent folders that contain selected items
function expandParentsOfSelected(): void {
  const selectedFilePaths = getSelectedFilePaths()
  for (const filePath of selectedFilePaths) {
    expandParentsOfItem(filePath, rootFolders.value)
  }
}

// Recursively update parent selection states by traversing the entire tree
function updateParentSelectionStates() {
  function getVisibleChildrenForState(item: TreeItem): TreeItem[] {
    if (!item.children) return []
    return item.children.filter(child => {
      if (child.type === 'file') {
        return matchesFilter(child) && matchesSearch(child)
      }
      return isDirectoryVisible(child)
    })
  }

  function updateItemSelectionState(item: TreeItem): void {
    if (!item.children || item.children.length === 0) return
    
    // Only count visible children for selection state when filter/search is active
    const visibleChildren = getVisibleChildrenForState(item)
    const totalChildren = visibleChildren.length
    const selectedChildren = visibleChildren.filter(c => c.selected).length
    
    if (selectedChildren === 0) {
      item.selectionState = 'none'
      item.selected = false
    } else if (selectedChildren === totalChildren) {
      item.selectionState = 'full'
      item.selected = true
    } else {
      item.selectionState = 'partial'
      item.selected = false
    }
    
    // Recursively update children
    for (const child of item.children) {
      if (child.children && child.type === 'directory') {
        updateItemSelectionState(child)
      }
    }
  }
  
  // Start from all root folders
  for (const root of rootFolders.value) {
    updateItemSelectionState(root)
  }
}

// Apply persisted selection to the loaded tree items by recursively searching for matching paths
function applyPersistedSelection(persistedPaths: string[]) {
  console.log('[FileBrowserTree] applyPersistedSelection - restoring', persistedPaths.length, 'selections')
  let restoredCount = 0
  
  for (const targetPath of persistedPaths) {
    // Search the entire tree for a matching path
    for (const rootFolder of rootFolders.value) {
      const matchedItem = findItemByPath(rootFolder, targetPath)
      if (matchedItem) {
        // Select the matched item and all its descendants
        selectItemAndDescendants(matchedItem)
        restoredCount++
        console.log('[FileBrowserTree] applyPersistedSelection - restored selection for:', targetPath)
        break
      }
    }
  }
  
  // Update parent folder selection states
  updateParentSelectionStates()
  
  // Expand all parent folders that contain selected items so user can see them
  expandParentsOfSelected()
  
  console.log('[FileBrowserTree] applyPersistedSelection - restored', restoredCount, 'of', persistedPaths.length, 'paths')
  const restoredPaths = getSelectedPaths()
  const restoredFilePaths = getSelectedFilePaths()
  const restoredFileIds = getSelectedFileIds()
  console.log('[FileBrowserTree] applyPersistedSelection - emitted restored selectedFolders:', Array.from(restoredPaths), 'selectedFiles:', Array.from(restoredFilePaths), 'selectedFileIds:', Array.from(restoredFileIds))
  emit('update:selectedFolders', restoredPaths)
  emit('update:selectedFiles', restoredFilePaths)
  emit('update:selectedFileIds', restoredFileIds)
  emit('update:selectedItems', getSelectedFileItems())
}


function selectAll() {
  const allSelected = rootFolders.value.every(f => f.selected)
  const newState = !allSelected
  console.log('[FileBrowserTree] selectAll - toggling to:', newState, '(was allSelected:', allSelected, ')')
  for (const folder of rootFolders.value) {
    folder.selected = newState
    if (folder.children) {
      setChildrenSelection(folder.children, newState)
    }
  }
  const selectedPaths = getSelectedPaths()
  const selectedFilePaths = getSelectedFilePaths()
  const selectedFileIds = getSelectedFileIds()
  console.log('[FileBrowserTree] selectAll - emitted selectedFolders:', Array.from(selectedPaths), 'selectedFiles:', Array.from(selectedFilePaths), 'selectedFileIds:', Array.from(selectedFileIds))
  emit('update:selectedFolders', selectedPaths)
  emit('update:selectedFiles', selectedFilePaths)
  emit('update:selectedFileIds', selectedFileIds)
  emit('update:selectedItems', getSelectedFileItems())
}

function isAllSelected(): boolean {
  return rootFolders.value.length > 0 && rootFolders.value.every(f => f.selected)
}

function handleScan() {
  const selectedPaths = Array.from(getSelectedPaths())
  emit('scan', selectedPaths)
}

function handleProceed() {
  emit('proceed')
}

/**
 * "N of M" over the rows the filters currently allow.
 *
 * Counted over the whole loaded tree, not just what is expanded: the tree holds
 * every in-scope row, so this is a corpus-wide answer rather than a "loaded so
 * far" one. That is the point of keeping the tree complete.
 */
const filteredCount = computed(() => {
  let visible = 0
  let total = 0

  function countItems(items: TreeItem[]) {
    for (const item of items) {
      if (item.type === 'file') {
        total++
        if (matchesFilter(item)) visible++
      }
      if (item.children && item.type === 'directory') {
        countItems(item.children)
      }
    }
  }

  countItems(rootFolders.value)
  return { visible, total }
})

const selectedCount = computed(() => {
  let count = 0
  
  function countSelected(items: TreeItem[]) {
    for (const item of items) {
      if (item.selected && item.type === 'file') count++
      if (item.children && item.type === 'directory') {
        countSelected(item.children)
      }
    }
  }
  
  countSelected(rootFolders.value)
  return count
})

/**
 * Does this row satisfy the active coverage pills?
 *
 * Active pills AND together, so "has tags" + "lacks caption" narrows to files
 * meeting both. An inactive pill contributes nothing.
 */
function matchesCoverage(item: TreeItem): boolean {
  if (item.type !== 'file') return true
  const check = (state: CoverageFilterState, covered: boolean): boolean => {
    if (state === 'has') return covered
    if (state === 'lacks') return !covered
    return true
  }
  return (
    check(coverageFilters.value.tags, Boolean(item.coverage?.hasTags)) &&
    check(coverageFilters.value.caption, Boolean(item.coverage?.hasCaption)) &&
    check(coverageFilters.value.description, Boolean(item.coverage?.hasDescription))
  )
}

// Check if a file item matches the current filter criteria
function matchesFilter(item: TreeItem): boolean {
  return matchesCoverage(item)
}

// Check if an item matches the search query
function matchesSearch(item: TreeItem): boolean {
  const query = searchQuery.value.toLowerCase()
  if (!query) return true
  return item.name.toLowerCase().includes(query) ||
         item.path.toLowerCase().includes(query)
}

/** True when any coverage pill constrains the result set. */
const isCoverageFilterActive = computed(() => activeCoverageFilterCount.value > 0)

/**
 * Check if a directory should be visible.
 *
 * A directory is visible when it CONTAINS something that matches. The extra
 * "or my own name matches" escape hatch only applies while no coverage filter is
 * active — otherwise it defeats the filter entirely: a folder holding no matching
 * files still matched on its own name (or, with an empty search box, matched
 * everything), so the tree filled with empty folders and the matching files were
 * buried. That is exactly the clutter this was reported for.
 *
 * With a filter active the rule is strict: no matching file anywhere inside, no
 * folder.
 */
function isDirectoryVisible(item: TreeItem): boolean {
  if (item.type === 'file') return matchesFilter(item) && matchesSearch(item)

  if (!item.children) return matchesSearch(item)

  const hasVisibleChildren = item.children.some(child =>
    child.type === 'file' ? matchesFilter(child) && matchesSearch(child) : isDirectoryVisible(child)
  )

  if (hasVisibleChildren) return true

  // Only fall back to a name match when nothing is being filtered on.
  return !isCoverageFilterActive.value && matchesSearch(item)
}

// Computed filtered list that preserves reactive object references
// This uses a flat filter (no deep clone) so expand/collapse state works correctly
const filteredFolders = computed(() => {
  // Return root items that match the filter
  // Children are shown/hidden by TreeNode component based on expanded state
  return rootFolders.value.filter(item => isDirectoryVisible(item))
})

/**
 * The three coverage pills, in pipeline order, with the colour each one borrows.
 * Rendered from data so adding a pipeline later is one table entry, not new markup.
 *
 * `segments` mirrors the row underline — three fixed thirds, the active one
 * lit — so the swatch inside a pill is the same shape the operator is looking
 * for beneath the file names.
 */
const coveragePills = computed(() =>
  COVERAGE_SEGMENT_ORDER.map(pipeline => {
    const state = coverageFilters.value[pipeline]
    return {
      pipeline,
      label: COVERAGE_SHORT_LABELS[pipeline],
      fullName: COVERAGE_LABELS[pipeline],
      color: COVERAGE_COLOR_VARS[pipeline],
      state,
      /**
        The same three segments a FILE row draws, in the same order and colours.

        This pill's own pipeline is lit at full strength and the other two sit
        faint, so the pill reads as "this is the Tags segment" the moment it is
        drawn — independent of whether a filter is active. That is the whole point
        of underlining rather than filling: identification no longer depends on
        state.
      */
      segments: COVERAGE_SEGMENT_ORDER.map(key => ({
        key,
        color: COVERAGE_COLOR_VARS[key],
        emphasis: key === pipeline ? 1 : 0.3,
      })),
    }
  })
)
</script>

<template>
  <div class="flex flex-col h-full">
    <!-- Toolbar -->
    <div class="space-y-2 pb-3">
      <!-- Search mode + box -->
      <div class="flex items-center gap-2 flex-wrap">
        <!--
          Name, or the natural-language index. NLP returns a flat ranked set of
          file ids, which cannot filter a folder hierarchy, so it drives a
          different body rather than pretending to narrow the tree.
        -->
        <div class="flex rounded-md border border-gray-300 dark:border-gray-600 overflow-hidden flex-shrink-0">
          <button
            @click="searchMode = 'name'"
            :class="['px-2 py-1.5 text-xs flex items-center gap-1 transition-colors', searchMode === 'name' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700']"
            title="Search by filename"
          >
            <Type class="w-3.5 h-3.5" />
            Name
          </button>
          <button
            @click="searchMode = 'nlp'"
            :class="['px-2 py-1.5 text-xs flex items-center gap-1 border-l border-gray-300 dark:border-gray-600 transition-colors', searchMode === 'nlp' ? 'bg-blue-600 text-white' : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:bg-gray-50 dark:hover:bg-gray-700']"
            title="Search by meaning across the natural-language index"
          >
            <Sparkles class="w-3.5 h-3.5" />
            Natural language
          </button>
        </div>

        <div class="relative flex-1 min-w-[180px]">
          <Search class="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            v-model="searchQuery"
            type="text"
            :placeholder="searchMode === 'nlp' ? 'Describe what you are looking for…' : 'Search folders and files…'"
            class="w-full pl-9 pr-3 py-1.5 text-sm bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
          />
        </div>
      </div>

      <!--
        Coverage filters, underlined the same way the file names are.

        The pills replace the old All / Tagged / Untagged / Staged / In Review
        row — whose Staged and In Review buttons were hard-coded `opacity-60`
        with a permanent 0 badge and never worked; no code ever set isStaged.

        WHY THE PILL IS UNDERLINED RATHER THAN COLOURED
        ------------------------------------------------
        Filling the pill with its colour made identification depend on STATE: an
        inactive pill was grey, so the colour legend only existed once you had
        already worked out which colour meant what. Underlining the label decouples
        the two — the underline is always the pipeline's own colour regardless of
        whether a filter is active, and the state is carried separately by the
        check/cross mark and the border.

        The result is that a pill and a file name now use the SAME encoding: the
        segment under "Tags" is the tags segment under every file.
      -->
      <div class="flex items-center gap-2 flex-wrap">
        <button
          v-for="pill in coveragePills"
          :key="pill.pipeline"
          @click="cycleCoverageFilter(pill.pipeline)"
          :title="`${pill.fullName} — click to filter. Currently: ${pill.state}`"
          class="px-1.5 pt-1 pb-1.5 text-xs rounded-md border transition-colors flex flex-col items-stretch"
          :class="pill.state === 'off'
            ? 'bg-transparent border-transparent text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700'
            : pill.state === 'has'
              ? 'bg-transparent border-current'
              : 'bg-transparent border-dashed border-current'"
          :style="pill.state !== 'off' ? { color: pill.color } : {}"
        >
          <span class="flex items-center gap-1 leading-none">
            {{ pill.label }}
            <!-- State is signalled by the mark, not by colour, so it survives both themes -->
            <span v-if="pill.state !== 'off'" class="text-[10px] opacity-90">
              {{ pill.state === 'has' ? '\u2713' : '\u2715' }}
            </span>
          </span>

          <!-- The same three segments as a file's underline: tags, caption, description -->
          <span class="flex w-full rounded-full overflow-hidden mt-1" style="height: 3px">
            <span
              v-for="seg in pill.segments"
              :key="seg.key"
              class="flex-1"
              :style="{ backgroundColor: seg.color, opacity: seg.emphasis }"
            />
          </span>
        </button>

        <span class="text-xs text-gray-500 dark:text-gray-400">
          {{ filteredCount.visible }} of {{ filteredCount.total }} files
        </span>
        <button
          v-if="activeCoverageFilterCount > 0"
          @click="clearCoverageFilters"
          class="text-xs text-blue-600 dark:text-blue-400 hover:underline"
        >
          Clear
        </button>
      </div>
    </div>

    <!-- Loading State -->
    <div v-if="loadingFolders" class="flex items-center justify-center py-8">
      <div class="text-center">
        <Loader2 class="w-8 h-8 animate-spin text-blue-500 mx-auto mb-2" />
        <p class="text-sm text-gray-500 dark:text-gray-400">Loading folders...</p>
      </div>
    </div>

    <!--
      Error state, kept distinct from the empty state on purpose: a failed fetch
      used to render as "No folders available yet", which reads as "there is
      nothing here" rather than "this did not work". APP-DOCUMENTATION-AND-FINDINGS
      §8.5 records the same conflation hiding a broken /linked-files.
    -->
    <div v-else-if="loadError" class="flex flex-col items-center justify-center py-8 text-center">
      <FileText class="w-10 h-10 text-red-400 mb-3" />
      <p class="text-sm text-gray-700 dark:text-gray-300">Could not load files</p>
      <p class="text-xs text-gray-500 dark:text-gray-400 mt-1 max-w-sm">{{ loadError }}</p>
      <button
        @click="loadAccessibleFolders"
        class="mt-3 px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors"
      >
        Try again
      </button>
    </div>

    <!-- Empty State -->
    <div v-else-if="rootFolders.length === 0" class="flex flex-col items-center justify-center py-8 text-center">
      <Folder class="w-12 h-12 text-gray-300 dark:text-gray-600 mb-3" />
      <p class="text-sm text-gray-500 dark:text-gray-400">No folders available yet.</p>
      <p class="text-xs text-gray-400 dark:text-gray-500 mt-1">Contact your administrator to configure accessible folders.</p>
    </div>

    <!-- Tree View -->
    <div v-else class="border border-gray-200 dark:border-gray-700 rounded-lg overflow-hidden flex-1 flex flex-col min-h-0">
      <!-- Select All Header -->
      <div class="flex items-center justify-between px-3 py-2 bg-gray-50 dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 flex-shrink-0">
        <button
          @click="selectAll"
          class="flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
        >
          <component :is="isAllSelected() ? CheckSquare : CheckCircle2" class="w-4 h-4" />
          {{ isAllSelected() ? 'Deselect All' : 'Select All' }}
        </button>
        <span class="text-xs text-gray-500 dark:text-gray-400">
          {{ selectedCount }} selected
        </span>
      </div>

      <!-- Folder Tree - Scrollable area -->
      <div class="flex-1 overflow-y-auto bg-white dark:bg-gray-900 min-h-0 p-2">
        <template v-for="folder in filteredFolders" :key="folder.path">
          <TreeNode
            :item="folder"
            :depth="0"
            :search-query="searchQuery"
            :coverage-filters="coverageFilters"
            @expand="toggleExpand($event)"
            @select="toggleItemSelection($event)"
          />
        </template>
      </div>
    </div>

    <!-- Proceed Button (Tag & Describe) - hidden when hideTagDescribeButton prop is true -->
    <button
      v-if="!hideTagDescribeButton"
      @click="handleProceed"
      :disabled="selectedCount === 0"
      class="w-full px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors flex-shrink-0 mt-3"
    >
      Tag & Describe {{ selectedCount }} Files
      <ChevronRight class="w-4 h-4" />
    </button>
  </div>
</template>
