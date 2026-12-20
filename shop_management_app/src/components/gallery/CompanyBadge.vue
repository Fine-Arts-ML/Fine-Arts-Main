<!-- CompanyBadge.vue - Small badge showing company name -->
<script setup lang="ts">
import { Building2, X } from 'lucide-vue-next'
import { computed } from 'vue'

const props = defineProps<{
  companyName: string
  isActive?: boolean
  removable?: boolean
}>()

const emit = defineEmits<{
  remove: []
}>()

const baseClasses = computed(() => {
  if (props.isActive === false) {
    return 'bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300'
  }
  return 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300'
})
</script>

<template>
  <span :class="['rounded-full px-2.5 py-0.5 text-xs font-medium flex items-center gap-1', baseClasses]">
    <Building2 class="w-3 h-3" />
    <span>{{ companyName }}</span>
    <button
      v-if="removable"
      @click="emit('remove')"
      class="ml-0.5 w-3 h-3 flex items-center justify-center rounded-full hover:bg-black/10 dark:hover:bg-white/10"
      :title="'Remove from ' + companyName"
    >
      <X class="w-2.5 h-2.5" />
    </button>
  </span>
</template>
