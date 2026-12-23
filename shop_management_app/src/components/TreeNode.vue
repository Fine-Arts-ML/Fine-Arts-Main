<script setup lang="ts">
import type { TreeItem, SelectionState, CoverageFilterState } from './FileBrowserTree.vue'
import FileCoverageIndicator from './FileCoverageIndicator.vue'
import { computed, ref } from 'vue'
import { ChevronRight, ChevronDown, CheckSquare, CheckCircle2, Circle, Minus, Folder, FolderOpen, ImageIcon, FileText, Loader2 } from 'lucide-vue-next'

const props = defineProps<{
  item: TreeItem
  depth?: number
  searchQuery?: string
  /**
   * Per-pipeline coverage constraints, owned by the parent.
   *
   * Each key is 'off' (no constraint), 'has' or 'lacks'. Held by FileBrowserTree
   * so every row filters on one source of truth, and passed down the recursion
   * rather than injected — the tree is not provide/inject anywhere else, and a
   * prop is visible in the template.
   */
  coverageFilters?: Record<'tags' | 'caption' | 'description', CoverageFilterState>
}>()

const nodeDepth = computed(() => props.depth ?? 0)

const emit = defineEmits<{
  expand: [item: TreeItem]
  select: [item: TreeItem]
}>()

/**
 * Thumbnail size, in CSS pixels.
 *
 * 20 rather than the 32 first tried: a tree row is already carrying a chevron,
 * a checkbox, a name and a coverage underline, and at 32 the name was truncated
 * to a few characters in the panel's default width. The proxy is asked for 2x
 * (40) so the image stays sharp on a HiDPI display while occupying 20 CSS px.
 */
const THUMB_CSS = 20
const THUMB_REQUEST = THUMB_CSS * 2

/**
 * Thumbnail state.
 *
 * A file Nextcloud cannot preview — every .tiff, see APP-DOCUMENTATION-AND-FINDINGS
 * §8.6b — returns a 404 and then falls back to a server-side render, which can
 * take seconds. If even that fails the row keeps the generic icon rather than
 * showing a broken-image glyph, and the flag is kept so a re-render (collapse /
 * expand) does not re-request a URL already known to be dead.
 */
const thumbnailFailed = ref(false)

const previewUrl = computed(() =>
  props.item.isImage
    ? `/api/files/preview-proxy/${props.item.fileid}?x=${THUMB_REQUEST}&y=${THUMB_REQUEST}`
    : ''
)

/**
 * Does this row satisfy the coverage constraints?
 *
 * ANDs the active pills together, so "has tags" + "lacks caption" narrows to
 * files that meet both. An inactive pill contributes nothing.
 */
function matchesCoverage(item: TreeItem): boolean {
  const filters = props.coverageFilters
  if (!filters) return true

  const check = (state: CoverageFilterState, covered: boolean): boolean => {
    if (state === 'has') return covered
    if (state === 'lacks') return !covered
    return true
  }

  return (
    check(filters.tags, Boolean(item.coverage?.hasTags)) &&
    check(filters.caption, Boolean(item.coverage?.hasCaption)) &&
    check(filters.description, Boolean(item.coverage?.hasDescription))
  )
}

// Filter helpers for TreeNode
function matchesFilter(item: TreeItem, filters?: Record<'tags' | 'caption' | 'description', CoverageFilterState>): boolean {
  if (item.type === 'file') {
    return matchesCoverage(item)
  }
  return true
}

function matchesSearch(item: TreeItem, query?: string): boolean {
  const q = (query || '').toLowerCase()
  if (!q) return true
  return item.name.toLowerCase().includes(q) ||
         item.path.toLowerCase().includes(q)
}

/**
 * Mirrors FileBrowserTree.isDirectoryVisible — the two must agree, or the parent
 * would count rows the child then hides.
 *
 * The "or my own name matches" escape hatch only applies while NO coverage filter
 * is active. With one active the rule is strict: a folder containing no matching
 * file is hidden, which is what stops the tree filling with empty folders when a
 * filter narrows the set to a handful of files.
 */
function isCoverageFilterActive(filters?: Record<'tags' | 'caption' | 'description', CoverageFilterState>): boolean {
  if (!filters) return false
  return filters.tags !== 'off' || filters.caption !== 'off' || filters.description !== 'off'
}

function isDirectoryVisible(item: TreeItem, query?: string, filters?: Record<'tags' | 'caption' | 'description', CoverageFilterState>): boolean {
  if (item.type === 'file') return matchesFilter(item, filters) && matchesSearch(item, query)

  const hasVisibleChildren = item.children
    ? item.children.some(child =>
        child.type === 'file' ? matchesFilter(child, filters) && matchesSearch(child, query) : isDirectoryVisible(child, query, filters)
      )
    // No children loaded — fall back to the name.
    : false

  if (hasVisibleChildren) return true

  return !isCoverageFilterActive(filters) && matchesSearch(item, query)
}

function getVisibleChildren(item: TreeItem, query?: string, filters?: Record<'tags' | 'caption' | 'description', CoverageFilterState>): TreeItem[] {
  if (!item.children) return []
  return item.children.filter(child =>
    child.type === 'file' ? matchesFilter(child, filters) && matchesSearch(child, query) : isDirectoryVisible(child, query, filters)
  )
}
</script>

<template>
  <div>
    <!-- Node Row -->
    <!--
      items-center centres the chevron, checkbox, thumbnail and name column on one
      line. The name column is a flex-col so its own contents stack predictably and
      the block sits centred against the thumbnail rather than being pushed up by
      baseline alignment.
    -->
    <div
      :class="['flex items-center gap-2 px-3 py-1 cursor-pointer transition-colors', item.selected ? 'bg-blue-50/50 dark:bg-blue-900/10' : 'hover:bg-gray-50 dark:hover:bg-gray-800']"
      :style="{ paddingLeft: `${nodeDepth * 16 + 12}px` }"
      @click="emit('select', item)"
    >
      <!-- Expand/Collapse -->
      <button
        v-if="item.type === 'directory'"
        @click.stop="emit('expand', item)"
        class="flex-shrink-0 p-0.5 rounded hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
      >
        <ChevronRight v-if="!item.expanded" class="w-3 h-3 text-gray-400" />
        <ChevronDown v-else class="w-3 h-3 text-gray-400" />
      </button>
      <div v-else class="w-4 flex-shrink-0" />

      <!--
        Checkbox, icon and name share ONE column, and the coverage underline
        spans the full width of that column. That is deliberate: the underline
        then starts level with the selection box rather than level with the
        thumbnail, so the three segments read as a rule under the whole entry.

        Indenting happens on the row (paddingLeft) and on the children wrapper, so
        this column needs no indent of its own.
      -->
      <div class="min-w-0 flex-1 flex flex-col justify-center leading-tight">
        <div class="flex items-center gap-2 min-w-0">
          <!-- Checkbox with selection state indicator -->
          <template v-if="item.type === 'directory'">
            <!-- Full selection: checked box -->
            <CheckSquare v-if="item.selectionState === 'full'" class="w-4 h-4 text-blue-400 flex-shrink-0" />
            <!-- Partial selection: indeterminate (minus sign) -->
            <Minus v-else-if="item.selectionState === 'partial'" class="w-4 h-4 text-blue-400 flex-shrink-0" />
            <!-- No selection: empty circle -->
            <Circle v-else class="w-4 h-4 text-blue-400 flex-shrink-0" />
          </template>
          <component :is="item.selected ? CheckSquare : Circle" v-else class="w-4 h-4 text-blue-400 flex-shrink-0" />

          <!-- Icon or thumbnail -->
          <template v-if="item.type === 'directory'">
            <FolderOpen v-if="item.expanded" class="w-4 h-4 text-blue-400 flex-shrink-0" />
            <Folder v-else class="w-4 h-4 text-blue-400 flex-shrink-0" />
          </template>
          <!--
            A real miniature for pictures. `loading="lazy"` + `decoding="async"`
            keep collapsed and off-screen rows from fetching pixels at all — the
            tree holds every row's METADATA, but only what is actually in the DOM
            asks for an image. See plans/assign-images-file-browser-uplift.md §5.
          -->
          <img
            v-else-if="item.isImage && !thumbnailFailed"
            :src="previewUrl"
            :alt="item.name"
            class="rounded object-cover flex-shrink-0 bg-gray-100 dark:bg-gray-700"
            :style="{ width: `${THUMB_CSS}px`, height: `${THUMB_CSS}px` }"
            loading="lazy"
            decoding="async"
            @error="thumbnailFailed = true"
          />
          <ImageIcon v-else-if="item.isImage" class="w-4 h-4 text-purple-500 flex-shrink-0" />
          <FileText v-else class="w-4 h-4 text-gray-400 flex-shrink-0" />

          <span class="text-sm text-gray-600 dark:text-gray-400 truncate">{{ item.name }}</span>
        </div>

        <!--
          Replaces the old Tagged/Untagged pill. Three fixed segments — tags,
          caption, description — in the pipeline colours, so one glance says what
          is attached. A file with none of the three draws nothing at all.

          `ml-6` aligns the rule with the checkbox (chevron column 16px + gap 8px)
          so it starts under the selection box rather than at the panel edge.
        -->
        <FileCoverageIndicator
          v-if="item.type === 'file'"
          :coverage="item.coverage"
          variant="underline"
          thickness="sm"
          class="ml-6 mt-0.5"
        />
      </div>
    </div>

    <!-- Children (recursive) - filtered by search and coverage -->
    <div v-if="item.expanded && getVisibleChildren(item, searchQuery, coverageFilters).length > 0" class="tree-children">
      <TreeNode
        v-for="child in getVisibleChildren(item, searchQuery, coverageFilters)"
        :key="child.path"
        :item="child"
        :depth="nodeDepth + 1"
        :search-query="searchQuery"
        :coverage-filters="coverageFilters"
        @expand="emit('expand', $event)"
        @select="emit('select', $event)"
      />
    </div>

    <!-- Loading indicator for children -->
    <div v-if="item.expanded && item.hasChildren && !item.children" class="py-1">
      <Loader2 class="w-3 h-3 animate-spin text-blue-500 inline-block" :style="{ marginLeft: `${(nodeDepth + 1) * 16 + 24}px` }" />
    </div>
  </div>
</template>

<style scoped>
.tree-children {
  border-left: 1px solid rgba(128, 128, 128, 0.1);
  margin-left: 16px;
}
</style>
