<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Search, X, Loader2, Users, FolderOpen, ShieldCheck, ShieldAlert,
  ChevronDown, ChevronRight, UserSearch,
} from 'lucide-vue-next'
import Button from '~/components/ui/Button.vue'
import Input from '~/components/ui/Input.vue'
import {
  useGalleryAccessDirectory,
  type GuestAccessEntry,
} from '~/composables/useGalleryAccessDirectory'

interface Props {
  /**
   * Scope the view to ONE gallery. When set, this is a simple "who can see this
   * gallery" list: no per-guest gallery breakdown (that would restate what the
   * operator already chose) and no gallery-name search.
   *
   * Omit for the all-galleries directory, where each row expands to show the
   * galleries that guest can reach.
   */
  galleryId?: number
  /** Gallery name, used in the scoped header. */
  galleryName?: string
}

const props = defineProps<Props>()
const emit = defineEmits<{ close: [] }>()

// The composable takes the gallery scope once, at construction, so a narrowed view
// cannot accidentally widen itself on a later search.
const {
  guests,
  totals,
  loading,
  error,
  searchQuery,
  fetchGuestAccess,
  searchGuestAccess,
} = useGalleryAccessDirectory({ galleryId: props.galleryId })

/**
 * True when scoped to a single gallery.
 *
 * This is the switch between two DIFFERENT views, not a styling variant:
 *   scoped    → a flat list of guests for one gallery (no expand, no gallery search)
 *   directory → every guest, each expandable into the galleries they can reach
 */
const isScoped = computed(() => typeof props.galleryId === 'number')

// Only the directory view has anything to expand — in the scoped view each guest
// has exactly one gallery, which is already implied by the header.
const expanded = ref<Set<number>>(new Set())

function toggleExpand(userId: number) {
  if (isScoped.value) return
  const next = new Set(expanded.value)
  if (next.has(userId)) next.delete(userId)
  else next.add(userId)
  expanded.value = next
}

const hasResults = computed(() => guests.value.length > 0)

function initialOf(entry: GuestAccessEntry): string {
  return (entry.displayName?.[0] || entry.uid?.[0] || '?').toUpperCase()
}

function handleClose() {
  emit('close')
}

onMounted(async () => {
  await fetchGuestAccess()
})
</script>

<template>
  <!--
    Sized to CONTENT, capped at 75vh — matching AccessManagementPanel. A fixed height
    would stretch a short list across the viewport and strand the footer; the guest
    list owns `flex-1 min-h-0 overflow-y-auto` so a long one still scrolls.
  -->
  <div class="flex flex-col min-h-0 max-h-[75vh] bg-card">
    <!-- Header -->
    <div class="flex items-start justify-between gap-4 px-6 py-4 border-b border-border flex-shrink-0">
      <div class="min-w-0">
        <h3 class="text-lg font-semibold text-foreground flex items-center gap-2">
          <component :is="isScoped ? FolderOpen : UserSearch" class="w-5 h-5 text-muted-foreground" />
          {{ isScoped ? 'Gallery Guests' : 'Guest Access' }}
        </h3>
        <p class="text-sm text-muted-foreground mt-0.5">
          <template v-if="isScoped">
            Guests who can view <strong class="text-foreground">{{ galleryName || 'this gallery' }}</strong>.
          </template>
          <template v-else>
            Which guests can reach which galleries. Search a guest or a gallery name.
          </template>
        </p>
      </div>
      <Button variant="ghost" size="icon" @click="handleClose" class="flex-shrink-0">
        <X class="w-4 h-4" />
      </Button>
    </div>

    <!--
      Search + stats.
      The search box only appears in the DIRECTORY view: in the scoped view the gallery
      is already fixed, so a "search galleries" field would offer nothing to find.
      Filtering by guest name is still available there, but as a plain field rather than
      a gallery-aware one.
    -->
    <div class="px-6 py-4 border-b border-border space-y-3 flex-shrink-0">
      <div class="relative">
        <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          v-model="searchQuery"
          :placeholder="isScoped
            ? 'Search guests...'
            : 'Search by guest name, username or gallery name...'"
          class="pl-9"
          @input="searchGuestAccess(searchQuery)"
        />
      </div>

      <div v-if="totals.guests > 0" class="flex flex-wrap gap-2 text-xs">
        <span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
          <Users class="w-3 h-3" />
          {{ totals.guests }} guest{{ totals.guests === 1 ? '' : 's' }}
        </span>
        <!-- Per-gALLERY grant counts are meaningless in the scoped view (every row
             is one gallery), so only the directory shows the source breakdown. -->
        <template v-if="!isScoped">
          <span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300">
            <ShieldCheck class="w-3 h-3" />
            {{ totals.grants }} grant{{ totals.grants === 1 ? '' : 's' }}
          </span>
          <span
            v-if="totals.allowListOnly > 0"
            class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300"
            title="Allowed via the legacy allowed_gallery_ids list. These cannot be revoked from the Access panel."
          >
            <ShieldAlert class="w-3 h-3" />
            {{ totals.allowListOnly }} legacy
          </span>
        </template>
      </div>
    </div>

    <!-- Error -->
    <div
      v-if="error"
      class="mx-6 mt-4 p-3 rounded-lg bg-destructive/10 border border-destructive text-destructive text-sm flex-shrink-0"
    >
      {{ error }}
    </div>

    <!-- Body -->
    <div class="flex-1 min-h-0 overflow-y-auto px-6 py-4">
      <div v-if="loading" class="flex items-center justify-center py-12">
        <Loader2 class="w-6 h-6 animate-spin text-muted-foreground" />
      </div>

      <div v-else-if="!hasResults" class="text-center py-12 text-muted-foreground">
        <Users class="w-12 h-12 mx-auto mb-3 opacity-50" />
        <p class="text-sm">
          <template v-if="searchQuery">No guests matching "{{ searchQuery }}"</template>
          <template v-else-if="isScoped">No guests have access to this gallery yet</template>
          <template v-else>No guest access recorded yet</template>
        </p>
        <p v-if="!searchQuery" class="text-xs mt-1">
          Grant access from a gallery's <strong>Manage Access</strong> panel.
        </p>
      </div>

      <!-- Table per DESIGN_PLAN §5.3: muted uppercase header, border-b rows only,
           bottom-border-only dividers, truncate on text cells. The directory view adds
           an expander column; the scoped view drops both it and the Galleries column,
           since every row there is the one gallery named in the header. -->
      <div v-else class="border border-border rounded-lg overflow-hidden">
        <table class="w-full">
          <thead>
            <tr class="bg-muted text-muted-foreground text-xs font-semibold uppercase tracking-wider">
              <th v-if="!isScoped" class="w-8 px-2 py-3" aria-label="Expand"></th>
              <th class="px-4 py-3 text-left">Guest</th>
              <th class="px-4 py-3 text-left">Username</th>
              <th v-if="!isScoped" class="px-4 py-3 text-center whitespace-nowrap">Galleries</th>
              <th class="px-4 py-3 text-left whitespace-nowrap">Source</th>
            </tr>
          </thead>
          <tbody>
            <template v-for="entry in guests" :key="entry.userId">
              <tr
                class="border-b border-border transition-colors"
                :class="isScoped ? '' : 'hover:bg-muted/50 cursor-pointer'"
                @click="toggleExpand(entry.userId)"
              >
                <!-- Expander — directory only -->
                <td v-if="!isScoped" class="px-2 py-3 text-center">
                  <ChevronDown v-if="expanded.has(entry.userId)" class="w-4 h-4 text-muted-foreground inline" />
                  <ChevronRight v-else class="w-4 h-4 text-muted-foreground inline" />
                </td>

                <!-- Guest -->
                <td class="px-4 py-3">
                  <div class="flex items-center gap-2 min-w-0">
                    <div class="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                      <span class="text-xs font-medium text-primary">{{ initialOf(entry) }}</span>
                    </div>
                    <span class="text-sm text-foreground truncate" :title="entry.displayName">
                      {{ entry.displayName }}
                    </span>
                  </div>
                </td>

                <!-- Username -->
                <td class="px-4 py-3">
                  <span class="text-sm text-muted-foreground truncate block max-w-[12rem]" :title="entry.uid">
                    {{ entry.uid }}
                  </span>
                  <span v-if="!entry.isActive" class="text-xs text-destructive">inactive</span>
                </td>

                <!-- Gallery count — directory only -->
                <td v-if="!isScoped" class="px-4 py-3 text-center whitespace-nowrap">
                  <span
                    class="text-xs font-medium rounded-full px-2.5 py-0.5"
                    :class="entry.galleryCount > 0
                      ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                      : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300'"
                  >
                    {{ entry.galleryCount }}
                  </span>
                </td>

                <!-- Source. Still shown when scoped: a legacy-only grant cannot be
                     revoked from the Access panel, which the operator needs to know. -->
                <td class="px-4 py-3 whitespace-nowrap">
                  <span
                    v-if="entry.galleries.length > 0"
                    class="text-xs font-medium rounded-full px-2.5 py-0.5"
                    :class="entry.galleries[0].source === 'granted'
                      ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                      : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300'"
                    :title="entry.galleries[0].source === 'granted'
                      ? 'Granted via bre_gallery_access — revocable in Manage Access'
                      : 'Present in the legacy allowed_gallery_ids list — not revocable from the UI'"
                  >
                    {{ entry.galleries[0].source === 'granted' ? 'granted' : 'legacy' }}
                  </span>
                  <span v-else class="text-xs text-muted-foreground">—</span>
                </td>
              </tr>

              <!-- Gallery breakdown — DIRECTORY view only. In the scoped view the gallery
                   is already fixed, so listing it again would duplicate the header. -->
              <tr v-if="!isScoped && expanded.has(entry.userId)" class="border-b border-border">
                <td colspan="5" class="px-4 py-3 bg-muted/20">
                  <div class="space-y-1.5">
                    <div
                      v-for="link in entry.galleries"
                      :key="`${entry.userId}-${link.id}`"
                      class="flex items-center justify-between gap-2 text-sm px-2 py-1.5 rounded bg-background/60"
                    >
                      <div class="flex items-center gap-2 min-w-0">
                        <FolderOpen class="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                        <span class="truncate">{{ link.name }}</span>
                        <span v-if="!link.isActive" class="text-xs text-muted-foreground italic">inactive</span>
                      </div>
                      <span
                        class="text-xs font-medium rounded-full px-2.5 py-0.5 flex-shrink-0"
                        :class="link.source === 'granted'
                          ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                          : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300'"
                      >
                        {{ link.source === 'granted' ? 'granted' : 'legacy' }}
                      </span>
                    </div>
                  </div>
                </td>
              </tr>
            </template>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Footer -->
    <div class="flex items-center justify-between gap-4 px-6 py-4 border-t border-border flex-shrink-0">
      <p class="text-xs text-muted-foreground">
        <template v-if="isScoped">
          {{ totals.guests }} guest{{ totals.guests === 1 ? '' : 's' }} can view this gallery
        </template>
        <template v-else>
          {{ totals.guests }} guest{{ totals.guests === 1 ? '' : 's' }} with gallery access
        </template>
      </p>
      <Button variant="outline" @click="handleClose">Done</Button>
    </div>
  </div>
</template>