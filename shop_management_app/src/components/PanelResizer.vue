<script setup lang="ts">
/**
 * PanelResizer — a draggable divider between two side-by-side panels.
 *
 * WHY A SEPARATE COMPONENT
 * ------------------------
 * The Assign Images modal fixed its left panel at `w-96`, which is too narrow to
 * show a file name beside a thumbnail once the tree carries one. Making it
 * resizable is the right fix, but the drag bookkeeping (pointer capture, clamping,
 * keyboard support) is fiddly and belongs in one place rather than in whichever
 * panel happens to need it next.
 *
 * HOW IT WORKS
 * ------------
 * The parent owns the width; this component only reports deltas. That keeps the
 * state where it can be persisted and keeps the component free of layout opinion.
 *
 * `leftWidthPx` is the width of the panel on the LEFT. Dragging right grows it;
 * the right-hand panel takes whatever remains, because the two are siblings in a
 * flex row and the right one is `flex-1`. That is what makes them "dependent on
 * each other" — one number governs the split.
 *
 * ACCESSIBILITY
 * -------------
 * A divider that only answers to a mouse excludes keyboard users. Arrow keys move
 * it, Home/End snap to the bounds, and `role="separator"` with aria-valuenow
 * announces the current size.
 */
import { computed, ref } from 'vue'

interface Props {
  /** Current width of the left panel, in pixels. */
  leftWidthPx: number
  /** Smallest the left panel may become. */
  minPx?: number
  /** Largest the left panel may become. */
  maxPx?: number
  /** Arrow-key step. */
  stepPx?: number
}

const props = withDefaults(defineProps<Props>(), {
  minPx: 220,
  maxPx: 900,
  stepPx: 16,
})

const emit = defineEmits<{
  'update:leftWidthPx': [width: number]
}>()

const dragging = ref(false)

/** Width the panel had when the drag began, so deltas are absolute not cumulative. */
let startWidth = 0
let startPointerX = 0

/** The container's width, captured at drag start to clamp the maximum. */
let containerWidth = 0

const clamp = (value: number): number => {
  // Leave at least `minPx` for the right-hand panel when one exists.
  const hardMax = containerWidth > 0 ? Math.min(props.maxPx, containerWidth - props.minPx) : props.maxPx
  return Math.max(props.minPx, Math.min(value, hardMax))
}

function onPointerDown(event: PointerEvent) {
  const parent = (event.target as HTMLElement).parentElement
  containerWidth = parent?.clientWidth ?? 0
  startWidth = props.leftWidthPx
  startPointerX = event.clientX
  dragging.value = true

  // Capture so the drag survives the pointer leaving the divider — without this
  // the divider is lost the moment the cursor moves faster than the handler.
  const target = event.target as HTMLElement
  target.setPointerCapture(event.pointerId)
  event.preventDefault()
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value) return
  emit('update:leftWidthPx', clamp(startWidth + (event.clientX - startPointerX)))
}

function endDrag(event: PointerEvent) {
  if (!dragging.value) return
  dragging.value = false
  const target = event.target as HTMLElement
  if (target.hasPointerCapture?.(event.pointerId)) {
    target.releasePointerCapture(event.pointerId)
  }
}

function onKeyDown(event: KeyboardEvent) {
  let next: number | null = null
  if (event.key === 'ArrowLeft') next = props.leftWidthPx - props.stepPx
  else if (event.key === 'ArrowRight') next = props.leftWidthPx + props.stepPx
  else if (event.key === 'Home') next = props.minPx
  else if (event.key === 'End') next = props.maxPx

  if (next === null) return
  event.preventDefault()
  emit('update:leftWidthPx', clamp(next))
}

const ariaNow = computed(() => Math.round(props.leftWidthPx))
</script>

<template>
  <div
    role="separator"
    aria-orientation="vertical"
    :aria-valuenow="ariaNow"
    aria-label="Resize the file browser panel"
    tabindex="0"
    class="relative flex-shrink-0 w-1.5 cursor-col-resize group focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
    :class="dragging ? 'bg-primary/40' : 'bg-transparent hover:bg-primary/20'"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="endDrag"
    @pointercancel="endDrag"
    @keydown="onKeyDown"
  >
    <!-- Grip dots, shown on hover or while dragging -->
    <div class="absolute inset-y-0 left-1/2 -translate-x-1/2 w-0.5 flex items-center justify-center">
      <div
        class="h-8 w-0.5 rounded-full transition-colors"
        :class="dragging ? 'bg-primary' : 'bg-border group-hover:bg-primary/60'"
      />
    </div>
  </div>
</template>

<style scoped>
/* The drag must not select text or scroll the page while it is in progress. */
:global(body.panel-resizing) {
  user-select: none;
  cursor: col-resize;
}
</style>