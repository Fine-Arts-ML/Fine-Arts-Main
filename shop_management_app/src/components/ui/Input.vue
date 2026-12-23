<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { cn } from '~/lib/constants'

interface Props {
  modelValue?: string
  type?: string
  placeholder?: string
  disabled?: boolean
  class?: string
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: '',
  type: 'text',
  placeholder: '',
  disabled: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: string]
}>()

/**
 * Expose the native <input> so consumers can call .focus() / .select() on it.
 *
 * Without this, `ref="..."` on <Input> resolves to the COMPONENT INSTANCE, because a
 * <script setup> component exposes nothing by default — so `inputRef.value.focus()`
 * would be undefined and silently do nothing.
 */
const inputEl = useTemplateRef<HTMLInputElement>('inputEl')
defineExpose({
  /** The underlying <input> element. */
  get element() {
    return inputEl.value
  },
  focus: (options?: FocusOptions) => inputEl.value?.focus(options),
  select: () => inputEl.value?.select(),
})

const inputClass = computed(() =>
  cn(
    'flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
    props.class
  )
)

function onInput(event: Event) {
  const target = event.target as HTMLInputElement
  emit('update:modelValue', target.value)
}
</script>

<template>
  <input
    ref="inputEl"
    :type="type"
    :class="inputClass"
    :placeholder="placeholder"
    :disabled="disabled"
    :value="modelValue"
    @input="onInput"
  />
</template>
