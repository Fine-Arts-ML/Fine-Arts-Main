<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch, inject, type Ref } from 'vue'
import { cn } from '~/lib/utils'

interface Props {
  class?: string
  open?: boolean
  /**
   * Suppress the built-in Escape-to-close. Set when a nested layer owns the key
   * (a combobox dropdown, a full-screen viewer) so Escape reaches that layer first.
   */
  escapeDisabled?: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{
  'close': []
  'update:open': [value: boolean]
}>()

// Inject open state from parent Dialog component via provide/inject
const dialogOpen = inject<Ref<boolean | undefined>>('dialogOpen', undefined as unknown as Ref<boolean | undefined>)

// Use injected open state if available, otherwise fall back to prop
const isOpen = computed(() => dialogOpen?.value ?? props.open ?? false)

const dialogClass = computed(() =>
  cn(
    'fixed left-1/2 top-1/2 z-50 flex flex-col w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 border bg-background p-6 shadow-lg duration-200 sm:rounded-lg',
    props.class
  )
)

function onOverlayClick(event: MouseEvent) {
  if ((event.target as HTMLElement).classList.contains('dialog-overlay')) {
    emit('close')
    emit('update:open', false)
  }
}

/**
 * Close on Escape.
 *
 * The listener is attached to `document` for the component's whole life, NOT only
 * while open: this component is always mounted (the `v-if` lives inside its own
 * template), so an onMounted-inside-a-v-if listener would never fire at all. Every
 * handler therefore re-checks `isOpen` before acting.
 *
 * `stopPropagation` gives the intended two-stage flow — a nested control (e.g. a
 * combobox) that consumes the key first keeps the dialog open, and the NEXT Escape
 * closes the dialog. Listeners on `document` fire in bubble phase, so a descendant
 * that calls stopPropagation preempts this one.
 *
 * `escapeDisabled` opts a consumer out, for when a higher layer (a nested modal, a
 * full-screen viewer) owns the keypress.
 */
function onDocumentKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape') return
  if (!isOpen.value) return
  if (props.escapeDisabled) return

  event.stopPropagation()
  emit('close')
  emit('update:open', false)
}

onMounted(() => {
  document.body.style.overflow = 'hidden'
  document.addEventListener('keydown', onDocumentKeydown)
})

onUnmounted(() => {
  document.body.style.overflow = ''
  document.removeEventListener('keydown', onDocumentKeydown)
})

// Restore body scroll only when the dialog actually closes; unmounting a sibling
// must not re-enable scrolling behind a still-open dialog.
watch(isOpen, (open) => {
  document.body.style.overflow = open ? 'hidden' : ''
})
</script>

<template>
  <div v-if="isOpen" class="dialog-overlay fixed inset-0 z-40 bg-black/80" @click="onOverlayClick">
    <div :class="dialogClass">
      <slot />
    </div>
  </div>
</template>
