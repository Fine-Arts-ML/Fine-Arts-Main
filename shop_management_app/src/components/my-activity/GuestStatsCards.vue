<!-- Stat strip for the guest "My Activity" dashboard -->
<template>
  <div class="bg-card border border-border rounded-lg p-3 mb-4">
    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
      <!-- New messages -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">New messages</span>
        <span class="text-xl font-bold text-blue-500">{{ stats.unreadMessages }}</span>
      </div>
      <!-- Likes -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Likes</span>
        <span class="text-xl font-bold text-pink-500">{{ stats.totalLikes }}</span>
      </div>
      <!-- Pending claims -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Pending claims</span>
        <span class="text-xl font-bold text-yellow-500">{{ stats.pendingClaims }}</span>
      </div>
      <!-- Claimed -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Claimed</span>
        <span class="text-xl font-bold text-green-500">{{ stats.claimedClaims }}</span>
      </div>
      <!-- Declined -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Declined</span>
        <span class="text-xl font-bold text-red-500">{{ stats.declinedClaims }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

interface StatsProps {
  unreadMessages?: number
  totalLikes?: number
  pendingClaims?: number
  claimedClaims?: number
  declinedClaims?: number
}

const props = withDefaults(defineProps<StatsProps>(), {
  unreadMessages: 0,
  totalLikes: 0,
  pendingClaims: 0,
  claimedClaims: 0,
  declinedClaims: 0,
})

const stats = computed(() => ({
  unreadMessages: props.unreadMessages,
  totalLikes: props.totalLikes,
  pendingClaims: props.pendingClaims,
  claimedClaims: props.claimedClaims,
  declinedClaims: props.declinedClaims,
}))
</script>