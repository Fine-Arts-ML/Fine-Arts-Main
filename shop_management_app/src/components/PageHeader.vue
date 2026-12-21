<script setup lang="ts">
/**
 * PageHeader
 *
 * The single page-title block used across the app, per DESIGN_PLAN.md §4.2 and the
 * App Settings page (`settings/app.vue`) which this reproduces.
 *
 * WHY SHARED
 * The four Tags & Descriptions pages each hand-rolled their own title block and
 * diverged: one used an <h2> inside a bordered card, one an <h1> with no description,
 * and one had no page header at all. Extracting the block means the four pages cannot
 * drift apart again — the same reasoning behind FileDetailModal and useInfiniteList.
 *
 * Structure: icon + title on one line, optional description below, optional actions
 * pushed to the right.
 */
defineProps<{
  /** Page title, rendered as <h1>. */
  title: string
  /** Supporting sentence shown under the title. */
  description?: string
  /** Lucide icon component shown to the left of the title. */
  icon?: any
}>()

// Actions are supplied via the default slot and right-aligned, matching DESIGN_PLAN §4.2.
</script>

<template>
  <div class="mb-6">
    <div class="flex items-start justify-between gap-4">
      <div class="min-w-0">
        <div class="flex items-center gap-2 mb-2">
          <component :is="icon" v-if="icon" class="w-6 h-6 text-gray-600 dark:text-gray-400 flex-shrink-0" />
          <h1 class="text-2xl font-bold text-gray-900 dark:text-gray-100 truncate">{{ title }}</h1>
        </div>
        <p v-if="description" class="text-gray-600 dark:text-gray-400">{{ description }}</p>
      </div>

      <!-- Optional right-hand actions -->
      <div v-if="$slots.default" class="flex items-center gap-2 flex-shrink-0">
        <slot />
      </div>
    </div>
  </div>
</template>