<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  Search, X, Loader2, Users, FolderOpen, ShieldCheck, ShieldAlert, ChevronDown, ChevronRight,
} from 'lucide-vue-next'
import Button from '~/components/ui/Button.vue'
import Input from '~/components/ui/Input.vue'
import {
  useGalleryAccessDirectory,
  type GuestAccessEntry,
} from '~/composables/useGalleryAccessDirectory'

interface Props {
  /** Narrow the matrix to one gallery. Omit for the all-galleries view. */
  galleryId?: number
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

// Which guest rows are expanded to show their gallery list.
const expanded = ref<Set<number>>(new Set())

function toggleExpand(userId: number) {
  const next = new Set(expanded.value)
  if (next.has(userId)) next.delete(userId)
  else next.add(userId)
  expanded.value = next
}

const hasResults = computed(() => guests.value.length > 0)

/** True when the matrix is scoped to a single gallery. */
const isScoped = computed(() => typeof props.galleryId === 'number')

function initialOf(entry: GuestAccessEntry): string {
  return (entry.displayName?.[0] || entry.uid?.[0] || '?').toUpperCase()
}

function handleClose() {
  emit('close')
}

onMounted(async () => {
  await fetchGuestAccess()
  // A scoped view has at most one gallery per guest, so expanding up front saves
  // the operator a click to see the answer.
  if (isScoped.value) {
    expanded.value = new Set(guests.value.map((g) => g.userId))
  }
})
</script>

<template>
  <div class="flex flex-col h-[70vh]">
    <!-- Header -->
    <div class="flex items-start justify-between pb-3 border-b">
      <div>
        <h3 class="text-lg font-semibold flex items-center gap-2">
          <Users class="w-5 h-5 text-primary" />
          Guest Access
        </h3>
        <p class="text-sm text-muted-foreground">
          {{ isScoped
            ? 'Guests with access to this gallery.'
            : 'Which guests can reach which galleries. Search a guest or a gallery name.' }}
        </p>
      </div>
      <Button variant="ghost" size="icon" @click="handleClose">
        <X class="w-4 h-4" />
      </Button>
    </div>

    <!-- Search + stats -->
    <div class="py-3 border-b space-y-3">
      <div class="relative">
        <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <Input
          v-model="searchQuery"
          placeholder="Search by guest name, username or gallery name..."
          class="pl-9"
          @input="searchGuestAccess(searchQuery)"
        />
      </div>

      <div v-if="totals.guests > 0" class="flex flex-wrap gap-2 text-xs">
        <span class="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300">
          <Users class="w-3 h-3" />
          {{ totals.guests }} guest{{ totals.guests === 1 ? '' : 's' }}
        </span>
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
      </div>
    </div>

    <!-- Error -->
    <div v-if="error" class="mt-3 p-3 rounded-lg bg-destructive/10 border border-destructive text-destructive text-sm">
      {{ error }}
    </div>

    <!-- Body -->
    <div class="flex-1 overflow-y-auto py-3">
      <div v-if="loading" class="flex items-center justify-center py-12">
        <Loader2 class="w-6 h-6 animate-spin text-muted-foreground" />
      </div>

      <div v-else-if="!hasResults" class="text-center py-12 text-muted-foreground">
        <Users class="w-12 h-12 mx-auto mb-3 opacity-50" />
        <p class="text-sm">
          {{ searchQuery ? `No guests or galleries matching "${searchQuery}"` : 'No guest access recorded yet' }}
        </p>
        <p class="text-xs mt-1">
          Grant access from a gallery's <strong>Manage Access</strong> panel.
        </p>
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="entry in guests"
          :key="entry.userId"
          class="border rounded-lg overflow-hidden"
        >
          <!-- Guest row -->
          <button
            type="button"
            class="w-full flex items-center justify-between gap-3 p-3 text-left hover:bg-muted/30 transition-colors"
            @click="toggleExpand(entry.userId)"
          >
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <span class="text-sm font-medium text-primary">{{ initialOf(entry) }}</span>
              </div>
              <div class="min-w-0">
                <p class="text-sm font-medium truncate">
                  {{ entry.displayName }}
                  <span v-if="!entry.isActive" class="ml-1 text-xs text-destructive">(inactive)</span>
                </p>
                <p class="text-xs text-muted-foreground truncate">{{ entry.uid }}</p>
              </div>
            </div>

            <div class="flex items-center gap-2 flex-shrink-0">
              <span
                class="text-xs font-medium rounded-full px-2.5 py-0.5"
                :class="entry.galleryCount > 0
                  ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                  : 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300'"
              >
                {{ entry.galleryCount }} {{ entry.galleryCount === 1 ? 'gallery' : 'galleries' }}
              </span>
              <ChevronDown v-if="expanded.has(entry.userId)" class="w-4 h-4 text-muted-foreground" />
              <ChevronRight v-else class="w-4 h-4 text-muted-foreground" />
            </div>
          </button>

          <!-- Gallery list -->
          <div v-if="expanded.has(entry.userId)" class="border-t bg-muted/20 p-3 space-y-1.5">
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
                class="text-[11px] font-medium rounded-full px-2 py-0.5 flex-shrink-0"
                :class="link.source === 'granted'
                  ? 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300'
                  : 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300'"
                :title="link.source === 'granted'
                  ? 'Granted via bre_gallery_access — revocable in Manage Access'
                  : 'Present in the legacy allowed_gallery_ids list — not revocable from the UI'"
              >
                {{ link.source === 'granted' ? 'granted' : 'legacy' }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Footer -->
    <div class="flex items-center justify-between pt-3 border-t">
      <p class="text-xs text-muted-foreground">
        {{ totals.guests }} guest{{ totals.guests === 1 ? '' : 's' }} with gallery access
      </p>
      <Button variant="outline" @click="handleClose">Done</Button>
    </div>
  </div>
</template>