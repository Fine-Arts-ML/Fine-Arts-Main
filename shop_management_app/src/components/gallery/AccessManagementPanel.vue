<script setup lang="ts">
import { ref, computed, nextTick, onUnmounted } from 'vue'
import {
  Search, X, UserPlus, UserX, Loader2, Users, AlertTriangle,
} from 'lucide-vue-next'
import { useAuth } from '~/composables/useAuth'
import Button from '../ui/Button.vue'
import Input from '../ui/Input.vue'
import ConfirmDialog from '../ui/ConfirmDialog.vue'

const { user: currentUser } = useAuth()

/** One row of the access table. */
interface AccessEntry {
  galleryId: number
  guestUserId: number
  grantedById: number
  grantedAt: string
  guestName?: string
  guestDisplayname?: string
  grantedByName?: string
}

interface Props {
  galleryId: number
  galleryName: string
  currentAccess: AccessEntry[]
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'update:access': [access: Props['currentAccess']]
  'close': []
}>()

// Current access list. Declared BEFORE the search computeds below, which read it —
// a computed body is lazy so this would work either way today, but relying on that
// ordering is exactly the kind of thing that breaks on a later refactor.
const accessList = ref([...props.currentAccess])
const accessCount = computed(() => accessList.value.length)

// Search state
const guestSearchQuery = ref('')
const searchResults = ref<Array<{
  id: number
  nextcloudUid: string
  displayName: string
  email: string
  role: string
  allowedGalleryIds: number[]
}>>([])
const searchLoading = ref(false)
const searchPerformed = ref(false)

/**
 * Ref to the <Input> component. `.focus()` is exposed by Input.vue itself — reading
 * the element directly is not possible, because a <script setup> component exposes
 * nothing by default and the ref would resolve to the instance.
 */
const searchInput = ref<InstanceType<typeof Input> | null>(null)

/**
 * Index of the highlighted result, for arrow-key navigation. -1 means "nothing
 * highlighted", so Enter never silently grants an arbitrary first row.
 */
const highlightedIndex = ref(-1)

/** Debounce handle for type-ahead search. */
let searchDebounce: ReturnType<typeof setTimeout> | null = null

/**
 * Results with guests who ALREADY have access removed.
 *
 * /api/users returns every role, but the grant endpoint rejects a non-guest with
 * 400 ("User is not a guest"). Listing an admin here would offer an action that can
 * only fail, so the list is narrowed to guests client-side.
 */
const selectableResults = computed(() =>
  searchResults.value.filter(
    (u) => u.role === 'guest' && !accessList.value.some((a) => a.guestUserId === u.id)
  )
)

/** True when the results dropdown should be visible. */
const showResults = computed(
  () => searchPerformed.value && (searchLoading.value || selectableResults.value.length > 0)
)

/** True when every matching user is already granted or is not a guest. */
const noGrantableResults = computed(
  () =>
    searchPerformed.value &&
    !searchLoading.value &&
    searchResults.value.length > 0 &&
    selectableResults.value.length === 0
)

function moveHighlight(delta: number) {
  const count = selectableResults.value.length
  if (count === 0) return
  // Wrap around so the list can be cycled with the arrow keys.
  const next = (highlightedIndex.value + delta + count) % count
  highlightedIndex.value = next
}

// Grant access state
const grantLoading = ref(false)

// Format date
function formatDate(dateStr: string): string {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  
  if (diffHours < 1) return 'Just now'
  if (diffHours < 24) return `${diffHours}h ago`
  const diffDays = Math.floor(diffHours / 24)
  if (diffDays === 1) return '1 day ago'
  return `${diffDays} days ago`
}

// Search guests
async function searchGuests() {
  if (!guestSearchQuery.value.trim()) {
    searchResults.value = []
    searchPerformed.value = false
    highlightedIndex.value = -1
    return
  }

  searchLoading.value = true
  try {
    const response = await $fetch(`/api/users?search=${encodeURIComponent(guestSearchQuery.value)}`)
    searchResults.value = response.users || []
    searchPerformed.value = true
    // Reset the highlight on every new result set: a stale index would point at a
    // different user than the one now under the cursor.
    highlightedIndex.value = selectableResults.value.length > 0 ? 0 : -1
  } catch (e: any) {
    console.error('Failed to search users:', e)
    searchResults.value = []
    searchPerformed.value = true
    highlightedIndex.value = -1
  } finally {
    searchLoading.value = false
  }
}

/**
 * Type-ahead: search as the operator types, debounced so a short name is not fired
 * once per keystroke.
 */
function onSearchInput() {
  if (searchDebounce) clearTimeout(searchDebounce)
  searchDebounce = setTimeout(() => {
    void searchGuests()
  }, 250)
}

/**
 * Key handling for the combobox.
 *   Down/Up  — move the highlight (wrapping)
 *   Enter    — grant the highlighted user, the same action as clicking "Grant"
 *   Escape   — dismiss the results without granting
 */
function onSearchKeydown(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    moveHighlight(1)
    return
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault()
    moveHighlight(-1)
    return
  }

  if (event.key === 'Enter') {
    // Without a highlight, Enter must NOT guess — falling back to row 0 would grant
    // someone the operator never chose.
    event.preventDefault()
    const target =
      highlightedIndex.value >= 0 ? selectableResults.value[highlightedIndex.value] : undefined
    if (target) void grantAccess(target.id)
    return
  }

  if (event.key === 'Escape') {
    // The revoke confirmation owns the keypress while it is open, so one Escape
    // dismisses the dialog rather than also closing the panel behind it.
    if (revokeTarget.value) return

    // Stage 1 of the intended flow: dismiss the dropdown. stopPropagation keeps the
    // keypress from ALSO closing the dialog, so the next Escape closes the modal.
    // Without it, one press would swallow both layers.
    if (!showResults.value) return
    event.stopPropagation()
    searchPerformed.value = false
    highlightedIndex.value = -1
  }
}

// Grant access
async function grantAccess(userId: number) {
  const user = searchResults.value.find(u => u.id === userId)
  if (!user) return
  
  // Check if already has access
  if (accessList.value.some(a => a.guestUserId === userId)) {
    alert('This user already has access to this gallery')
    return
  }
  
  grantLoading.value = true
  try {
    const currentUserId = currentUser.value?.id
    
    const result = await $fetch(`/api/galleries/${props.galleryId}/access`, {
      method: 'POST',
      body: {
        guestUserId: userId,
        grantedById: currentUserId,
      },
    })

    // Merge over the search row rather than pushing the response blindly.
    //
    // The client already knows who this user is — it came from the search results —
    // so the name must never depend on the POST echoing it back. Before this, a
    // response carrying only the junction columns rendered the row as "User 5".
    const picked = searchResults.value.find((u) => u.id === userId)
    accessList.value.push({
      ...picked,
      ...result,
      guestUserId: result.guestUserId ?? userId,
      guestName: result.guestName ?? picked?.nextcloudUid,
      guestDisplayname: result.guestDisplayname ?? picked?.displayName ?? undefined,
    })
    emit('update:access', accessList.value)

    // Remove from search results
    searchResults.value = searchResults.value.filter(u => u.id !== userId)
    highlightedIndex.value = -1

    // Keep the operator in the search box so several guests can be granted in a row.
    // Clicking a result moves focus to it, so it has to be returned deliberately.
    nextTick(() => searchInput.value?.focus())
  } catch (e: any) {
    alert(e.message || 'Failed to grant access')
  } finally {
    grantLoading.value = false
  }
}

/**
 * Revoke confirmation.
 *
 * The native confirm() was replaced with the app's own dialog: it is unstyled, blocks
 * the thread, and cannot name the guest or show a busy state. `revokeTarget` holds the
 * row being confirmed so the dialog can show WHO is losing access.
 */
const revokeTarget = ref<AccessEntry | null>(null)
const revokeBusy = ref(false)

/** Open the confirmation dialog for a row. */
function requestRevoke(entry: AccessEntry) {
  revokeTarget.value = entry
}

function cancelRevoke() {
  if (revokeBusy.value) return
  revokeTarget.value = null
}

/** Perform the revocation once confirmed. */
async function confirmRevoke() {
  const entry = revokeTarget.value
  if (!entry || revokeBusy.value) return

  revokeBusy.value = true
  try {
    await $fetch(`/api/galleries/${props.galleryId}/access/${entry.guestUserId}`, {
      method: 'DELETE',
    })

    accessList.value = accessList.value.filter(a => a.guestUserId !== entry.guestUserId)
    emit('update:access', accessList.value)
    revokeTarget.value = null
  } catch (e: any) {
    alert(e.message || 'Failed to revoke access')
  } finally {
    revokeBusy.value = false
  }
}

// Get display name for a user
function getDisplayName(entry: typeof accessList.value[0]): string {
  return entry.guestDisplayname || entry.guestName || `User ${entry.guestUserId}`
}

/**
 * Avatar initial. `getDisplayName(entry)[0]` would throw on an empty string and
 * render nothing for `undefined?.[0]`, so the fallback is resolved here instead.
 */
function getInitial(displayName: string | undefined, uid: string | undefined): string {
  return (displayName?.[0] || uid?.[0] || '?').toUpperCase()
}

function handleClose() {
  emit('close')
}

// A pending debounce must not fire after the dialog is gone.
onUnmounted(() => {
  if (searchDebounce) clearTimeout(searchDebounce)
})
</script>

<template>
  <!--
    Sized to CONTENT, capped at 75vh. This panel used to hardcode h-[60vh] inside a
    h-[75vh] dialog: two independent fixed heights that never agreed, so the footer was
    stranded ~15vh above the dialog's bottom edge with a dead strip beneath it.

    The panel now owns the single cap. Its guest list carries `flex-1 min-h-0
    overflow-y-auto`, so a one-guest list fits its content (no dead space) and a long
    one scrolls internally. `min-h-0` is load-bearing — without it a flex child refuses
    to shrink below its content height and the dialog overflows instead of scrolling.
  -->
  <div class="flex flex-col min-h-0 max-h-[75vh] bg-card">
    <!-- Header -->
    <div class="flex items-start justify-between gap-4 px-6 py-4 border-b border-border flex-shrink-0">
      <div class="min-w-0">
        <h3 class="text-lg font-semibold text-foreground flex items-center gap-2">
          <Users class="w-5 h-5 text-muted-foreground" />
          Manage Access
        </h3>
        <p class="text-sm text-muted-foreground mt-0.5">
          Control who can view "{{ galleryName }}"
        </p>
      </div>
      <Button variant="ghost" size="icon" @click="handleClose" class="flex-shrink-0">
        <X class="w-4 h-4" />
      </Button>
    </div>

    <!-- Grant Access Section -->
    <div class="px-6 py-4 border-b border-border flex-shrink-0">
      <div class="flex items-center gap-2 mb-3">
        <UserPlus class="w-4 h-4 text-muted-foreground" />
        <span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Grant Access
        </span>
      </div>

      <!--
        Combobox. Search fires while typing (debounced) rather than on Enter, and the
        result list is navigable: Up/Down move the highlight, Enter grants it — the
        same action as the Grant button. `role="combobox"` + aria attributes are set on
        the input so a screen reader announces the listbox it controls.
      -->
      <div class="flex gap-2">
        <div class="flex-1 relative">
          <Search class="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
          <Input
            ref="searchInput"
            v-model="guestSearchQuery"
            placeholder="Type a guest name to search..."
            class="pl-9 pr-9"
            role="combobox"
            aria-autocomplete="list"
            :aria-expanded="showResults"
            aria-controls="guest-search-results"
            @input="onSearchInput"
            @keydown="onSearchKeydown"
          />
          <Loader2
            v-if="searchLoading"
            class="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 animate-spin text-muted-foreground"
          />
        </div>
      </div>

      <!-- Results -->
      <div
        v-if="showResults"
        id="guest-search-results"
        role="listbox"
        class="mt-3 border border-border rounded-lg divide-y divide-border max-h-48 overflow-y-auto"
      >
        <div
          v-for="(user, index) in selectableResults"
          :key="user.id"
          role="option"
          :aria-selected="index === highlightedIndex"
          class="flex items-center justify-between gap-3 p-3 cursor-pointer transition-colors"
          :class="index === highlightedIndex ? 'bg-muted' : 'hover:bg-muted/50'"
          @click="grantAccess(user.id)"
          @mouseenter="highlightedIndex = index"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div class="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
              <span class="text-sm font-medium text-primary">
                {{ getInitial(user.displayName, user.nextcloudUid) }}
              </span>
            </div>
            <div class="min-w-0">
              <p class="text-sm font-medium text-foreground truncate">
                {{ user.displayName || user.nextcloudUid }}
              </p>
              <p class="text-xs text-muted-foreground truncate">{{ user.nextcloudUid }}</p>
            </div>
          </div>
          <!-- Kept as an explicit affordance for mouse users and as a visible reminder
               that Enter does the same thing. -->
          <Button variant="outline" size="sm" :disabled="grantLoading" @click.stop="grantAccess(user.id)">
            <UserPlus class="w-3 h-3 mr-1" />
            Grant
          </Button>
        </div>
      </div>

      <!-- Matches existed, but none could be granted (all already have access, or are
           not guests — the grant endpoint rejects a non-guest). -->
      <div
        v-if="noGrantableResults"
        class="mt-3 text-center py-4 rounded-lg border border-dashed border-border text-muted-foreground"
      >
        <p class="text-sm">No guests available to grant</p>
        <p class="text-xs mt-1">Matching users already have access, or are not guests.</p>
      </div>

      <div
        v-else-if="searchPerformed && !searchLoading && selectableResults.length === 0"
        class="mt-3 text-center py-4 rounded-lg border border-dashed border-border text-muted-foreground"
      >
        <p class="text-sm">No guests found matching "{{ guestSearchQuery }}"</p>
      </div>

      <p v-if="showResults" class="mt-2 text-xs text-muted-foreground">
        ↑↓ to navigate · Enter to grant · Esc to dismiss
      </p>
    </div>

    <!-- Current Access List -->
    <div class="flex-1 min-h-0 overflow-y-auto px-6 py-4">
      <div class="flex items-center gap-2 mb-3">
        <Users class="w-4 h-4 text-muted-foreground" />
        <span class="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Current Access ({{ accessCount }})
        </span>
      </div>

      <div v-if="accessList.length === 0" class="text-center py-10 text-muted-foreground">
        <Users class="w-12 h-12 mx-auto mb-3 opacity-50" />
        <p class="text-sm">No guests have access to this gallery</p>
        <p class="text-xs mt-1">Search above to grant access</p>
      </div>

      <!-- Table, matching GuestAccessMatrix and DESIGN_PLAN §5.3: muted uppercase
           header, border-b rows only, truncate on text cells. The previous card rows
           stacked the granter and the date into one muted line, which made neither
           scannable once the list grew. -->
      <div v-else class="border border-border rounded-lg overflow-hidden">
        <table class="w-full">
          <thead>
            <tr class="bg-muted text-muted-foreground text-xs font-semibold uppercase tracking-wider">
              <th class="px-4 py-3 text-left">Guest</th>
              <th class="px-4 py-3 text-left">Username</th>
              <th class="px-4 py-3 text-left whitespace-nowrap">Granted BY</th>
              <th class="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="entry in accessList"
              :key="entry.guestUserId"
              class="border-b border-border last:border-b-0 hover:bg-muted/50 transition-colors"
            >
              <!-- Guest -->
              <td class="px-4 py-3">
                <div class="flex items-center gap-2 min-w-0">
                  <div class="w-7 h-7 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                    <span class="text-xs font-medium text-primary">
                      {{ getInitial(entry.guestDisplayname, entry.guestName) }}
                    </span>
                  </div>
                  <span class="text-sm text-foreground truncate" :title="getDisplayName(entry)">
                    {{ getDisplayName(entry) }}
                  </span>
                </div>
              </td>

              <!-- Username — was previously collapsed into the granter line, so the
                   actual account could not be read at a glance. -->
              <td class="px-4 py-3">
                <span
                  class="text-sm text-muted-foreground truncate block max-w-[10rem]"
                  :title="entry.guestName || ''"
                >
                  {{ entry.guestName || '—' }}
                </span>
              </td>

              <!-- Granted: who, then when. Split across two lines rather than joined
                   with a middot, which read as one undifferentiated string.
                   No 'Admin' fallback: the endpoint never returned grantedByName, so
                   every row asserted a role that was never resolved. An unresolved
                   granter shows a dash instead of inventing one. -->
              <td class="px-4 py-3 whitespace-nowrap">
                <span class="text-sm text-foreground block truncate max-w-[9rem]">
                  {{ entry.grantedByName || '—' }}
                </span>
                <span class="text-xs text-muted-foreground">{{ formatDate(entry.grantedAt) }}</span>
              </td>

              <td class="px-4 py-3 text-right">
                <!-- `destructive`, not a colour override: Button's cn() is a plain join
                     with no tailwind-merge, so appending text-destructive to a ghost
                     button does not reliably beat hover:text-accent-foreground. -->
                <Button
                  variant="destructive"
                  size="icon"
                  title="Revoke access"
                  @click="requestRevoke(entry)"
                >
                  <UserX class="w-4 h-4" />
                </Button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>

    <!-- Footer -->
    <div class="flex items-center justify-between gap-4 px-6 py-4 border-t border-border flex-shrink-0">
      <p class="text-xs text-muted-foreground">
        {{ accessCount }} user{{ accessCount !== 1 ? 's' : '' }} have access to this gallery
      </p>
      <Button variant="outline" @click="handleClose">Done</Button>
    </div>

    <!-- Revoke confirmation. Teleported to <body> by ConfirmDialog, so it renders
         above this panel rather than being clipped by its overflow container. -->
    <ConfirmDialog
      :open="revokeTarget !== null"
      title="Revoke access?"
      message="Remove access for"
      :subject="revokeTarget ? getDisplayName(revokeTarget) : ''"
      confirm-label="Revoke access"
      cancel-label="Keep access"
      :busy="revokeBusy"
      variant="destructive"
      @confirm="confirmRevoke"
      @cancel="cancelRevoke"
      @update:open="(v: boolean) => { if (!v) cancelRevoke() }"
    />
  </div>
</template>
