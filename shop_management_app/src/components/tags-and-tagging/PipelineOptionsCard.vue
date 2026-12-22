<script setup lang="ts">
/**
 * Pipeline Options Card
 *
 * One reusable body for the three generator pipelines (tags / descriptions /
 * captions). Rendered inside the tabbed "Generation Options" card on
 * /tags-and-tagging/tags, once per active pipeline.
 *
 * Extracted rather than triplicated on purpose: the settings block previously
 * existed only for tags, and the findings doc records repeatedly how near-identical
 * copies of a block diverge (missing caption buttons, unscoped endpoints, ...).
 * The per-pipeline differences live in the `profile` prop, never in the template.
 *
 * Markup mirrors the original "Tag Generation Settings" body so the redesign
 * stays visually identical to what the operator already uses.
 */
import { computed } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import type { PipelineProfile } from '~/composables/useGeneratorOptions'

interface Props {
  profile: PipelineProfile
  /** Current option values for the active pipeline */
  quantity: number
  temperature: number
  maxTokens: number
  thinkingEnabled: boolean
  customPrompt: string
  /** Built-in GUIDANCE for this pipeline, shown as the textarea placeholder */
  placeholderPrompt: string
  /** What the server always enforces, stated so the operator knows its limits */
  formatNote: string
  /** True when any value deviates from the profile default */
  customized: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'update:quantity', value: number): void
  (e: 'update:temperature', value: number): void
  (e: 'update:maxTokens', value: number): void
  (e: 'update:thinkingEnabled', value: boolean): void
  (e: 'update:customPrompt', value: string): void
  (e: 'reset'): void
}>()

// --- Formatting helpers -----------------------------------------------------

/** 30000 → "30,000" so a wide token range stays readable inside a slider label. */
function formatNumber(value: number): string {
  return value.toLocaleString('en-US')
}

const temperatureDisplay = computed(() => props.temperature.toFixed(1))

/** Position of a value inside its range, as a 0–100 percentage. */
function percentOf(value: number, min: number, max: number): number {
  if (max === min) return 0
  return ((value - min) / (max - min)) * 100
}

const tokensPercent = computed(() =>
  percentOf(props.maxTokens, props.profile.maxTokens.min, props.profile.maxTokens.max)
)

const quantityPercent = computed(() =>
  percentOf(props.quantity, props.profile.quantity.min, props.profile.quantity.max)
)

const temperaturePercent = computed(() =>
  percentOf(props.temperature, props.profile.temperature.min, props.profile.temperature.max)
)

/**
 * "20" + "tags" → "20 tags".
 *
 * The value and its unit used to be separate <span>s with a literal space in
 * the template between them, but Vue's default whitespace handling condenses a
 * newline-separated gap between elements away, rendering "20tags". Interpolating
 * into ONE string makes the gap unconditional instead of layout-dependent.
 */
const quantityDisplay = computed(() => `${props.quantity} ${props.profile.quantityUnit}`)

/**
 * Plain-language verb for the prompt heading, derived from the pipeline's unit so
 * the wording stays in step with the profile ("tagged" / "described" / "titled").
 * Kept here rather than in the profile: it is UI copy, not a server bound.
 */
const QUANTITY_VERB: Record<string, string> = {
  tags: 'tagged',
  sentences: 'described',
  characters: 'titled',
}

const quantityUnitWord = computed(() => QUANTITY_VERB[props.profile.quantityUnit] ?? 'described')
</script>

<template>
  <div class="space-y-5">
    <!-- Quantity knob — the one control that defines this pipeline's output shape -->
    <div>
      <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        {{ profile.quantityLabel }}:
        <span class="text-purple-600 dark:text-purple-400">{{ quantityDisplay }}</span>
      </label>
      <!-- The fill is painted on the input's OWN background via --fill (see
           .pipeline-range below). It used to be an absolutely-positioned div
           behind the input, but the input's opaque gray background covered it. -->
      <input
        :value="quantity"
        type="range"
        class="pipeline-range w-full"
        :style="{ '--fill': `${quantityPercent}%` }"
        :min="profile.quantity.min"
        :max="profile.quantity.max"
        :step="profile.quantity.step"
        @input="emit('update:quantity', Number(($event.target as HTMLInputElement).value))"
      />
      <div class="flex justify-between text-xs text-gray-500 mt-1">
        <span>{{ profile.quantity.min }}</span>
        <span>{{ profile.quantity.max }}</span>
      </div>
    </div>

    <!-- Model Temperature -->
    <div>
      <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        Model Temperature: <span class="text-purple-600 dark:text-purple-400">{{ temperatureDisplay }}</span>
      </label>
      <input
        :value="temperature"
        type="range"
        class="pipeline-range w-full"
        :style="{ '--fill': `${temperaturePercent}%` }"
        :min="profile.temperature.min"
        :max="profile.temperature.max"
        :step="profile.temperature.step"
        @input="emit('update:temperature', Number(($event.target as HTMLInputElement).value))"
      />
      <div class="flex justify-between text-xs text-gray-500 mt-1">
        <span>{{ profile.temperature.min }} (precise)</span>
        <span>{{ profile.temperature.max }} (creative)</span>
      </div>
    </div>

    <!-- Max Tokens -->
    <div>
      <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
        Max Tokens: <span class="text-purple-600 dark:text-purple-400">{{ formatNumber(maxTokens) }}</span>
      </label>
      <input
        :value="maxTokens"
        type="range"
        class="pipeline-range w-full"
        :style="{ '--fill': `${tokensPercent}%` }"
        :min="profile.maxTokens.min"
        :max="profile.maxTokens.max"
        :step="profile.maxTokens.step"
        @input="emit('update:maxTokens', Number(($event.target as HTMLInputElement).value))"
      />
      <div class="flex justify-between text-xs text-gray-500 mt-1">
        <span>{{ formatNumber(profile.maxTokens.min) }}</span>
        <span>{{ formatNumber(profile.maxTokens.max) }}</span>
      </div>
      <p class="text-xs text-gray-500 mt-1">
        Output budget for this run. Large images consume many input tokens, so the default is generous;
        the model's own context window still applies as the real ceiling.
      </p>
    </div>

    <!-- Enable Thinking -->
    <div>
      <label class="flex items-center justify-between cursor-pointer">
        <div>
          <span class="text-sm font-medium text-gray-700 dark:text-gray-300">Enable Thinking</span>
          <p class="text-xs text-gray-500 mt-0.5">{{ profile.thinking.hint }}</p>
        </div>
        <button
          type="button"
          :aria-pressed="thinkingEnabled"
          @click="emit('update:thinkingEnabled', !thinkingEnabled)"
          :class="['relative inline-flex h-6 w-11 items-center rounded-full transition-colors', thinkingEnabled ? 'bg-blue-600' : 'bg-gray-300 dark:bg-gray-600']"
        >
          <span :class="['inline-block h-4 w-4 transform rounded-full bg-white transition-transform', thinkingEnabled ? 'translate-x-6' : 'translate-x-1']" />
        </button>
      </label>
    </div>

    <!-- Custom guidance — the ONLY editable part of the prompt. Role, length and
         output format stay server-controlled so a non-technical operator cannot
         break the contract the endpoint's parser depends on. -->
    <div>
      <div class="flex items-center justify-between mb-2">
        <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">
          How should the image be {{ quantityUnitWord }}?
          <span class="text-gray-400 dark:text-gray-500 font-normal">(optional — leave empty for the built-in guidance)</span>
        </label>
        <button
          v-if="customized"
          type="button"
          class="flex items-center gap-1 text-xs text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 transition-colors"
          title="Reset this pipeline to its defaults"
          @click="emit('reset')"
        >
          <RotateCcw class="w-3 h-3" />
          Reset
        </button>
      </div>
      <textarea
        :value="customPrompt"
        rows="6"
        class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100 resize-y"
        :placeholder="placeholderPrompt"
        @input="emit('update:customPrompt', ($event.target as HTMLTextAreaElement).value)"
      />
      <p class="text-xs text-gray-500 mt-1">
        This changes only what gets described — the output format and the length limits are
        always applied by the system{{ formatNote ? ` (${formatNote})` : '' }}.
      </p>
    </div>
  </div>
</template>

<style scoped>
/**
 * Range input with a filled track, drawn on the element's OWN background.
 *
 * `appearance-none` removes the native track, so the previous attempt placed a
 * positioned <div> behind the input — but the input paints an opaque gray
 * background over it, hiding the fill completely. Styling the input's own
 * background with a two-stop gradient driven by the --fill custom property
 * removes the stacking problem: one element, so fill and thumb can never end up
 * on opposite sides of each other.
 */
.pipeline-range {
  -webkit-appearance: none;
  appearance: none;
  height: 0.5rem;
  border-radius: 9999px;
  cursor: pointer;
  background: linear-gradient(
    to right,
    #2563eb 0%,
    #2563eb var(--fill, 0%),
    var(--track-idle, #e5e7eb) var(--fill, 0%),
    var(--track-idle, #e5e7eb) 100%
  );
  --track-idle: #e5e7eb; /* gray-200 */
}

:global(.dark) .pipeline-range {
  --track-idle: #374151; /* gray-700 */
}

/* WebKit thumb */
.pipeline-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 1rem;
  height: 1rem;
  border-radius: 9999px;
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.15);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  cursor: pointer;
}

/* Firefox thumb */
.pipeline-range::-moz-range-thumb {
  width: 1rem;
  height: 1rem;
  border-radius: 9999px;
  background: #ffffff;
  border: 1px solid rgba(0, 0, 0, 0.15);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  cursor: pointer;
}

.pipeline-range:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}
</style>
