<!-- Stats Cards for Annotations & Interest Dashboard -->
<template>
  <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 mb-6">
    <!-- Total Likes -->
    <div class="bg-card border border-border rounded-lg p-4 text-center">
      <div class="flex items-center justify-center gap-2 mb-2">
        <Heart class="w-4 h-4 text-pink-500" />
      </div>
      <div class="text-2xl font-bold text-foreground">{{ stats.totalLikes }}</div>
      <div class="text-xs text-muted-foreground mt-1">Total Likes</div>
    </div>

    <!-- Pending Claims -->
    <div class="bg-card border border-border rounded-lg p-4 text-center border-l-4 border-l-yellow-500">
      <div class="flex items-center justify-center gap-2 mb-2">
        <Clock class="w-4 h-4 text-yellow-500" />
      </div>
      <div class="text-2xl font-bold text-yellow-600 dark:text-yellow-400">{{ stats.pendingClaims }}</div>
      <div class="text-xs text-muted-foreground mt-1">Pending Claims</div>
    </div>

    <!-- Claimed Claims -->
    <div class="bg-card border border-border rounded-lg p-4 text-center border-l-4 border-l-green-500">
      <div class="flex items-center justify-center gap-2 mb-2">
        <Check class="w-4 h-4 text-green-500" />
      </div>
      <div class="text-2xl font-bold text-green-600 dark:text-green-400">{{ stats.claimedClaims }}</div>
      <div class="text-xs text-muted-foreground mt-1">Claimed</div>
    </div>

    <!-- Declined Claims -->
    <div class="bg-card border border-border rounded-lg p-4 text-center border-l-4 border-l-red-500">
      <div class="flex items-center justify-center gap-2 mb-2">
        <X class="w-4 h-4 text-red-500" />
      </div>
      <div class="text-2xl font-bold text-red-600 dark:text-red-400">{{ stats.declinedClaims }}</div>
      <div class="text-xs text-muted-foreground mt-1">Declined</div>
    </div>

    <!-- Unanswered Annotations -->
    <div class="bg-card border border-border rounded-lg p-4 text-center border-l-4 border-l-blue-500">
      <div class="flex items-center justify-center gap-2 mb-2">
        <MessageSquare class="w-4 h-4 text-blue-500" />
      </div>
      <div class="text-2xl font-bold text-blue-600 dark:text-blue-400">{{ stats.unansweredAnnotations }}</div>
      <div class="text-xs text-muted-foreground mt-1">Unanswered</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { Heart, Clock, Check, X, MessageSquare } from 'lucide-vue-next'

interface StatsProps {
  totalLikes?: number
  pendingClaims?: number
  claimedClaims?: number
  declinedClaims?: number
  unansweredAnnotations?: number
}

const props = withDefaults(defineProps<StatsProps>(), {
  totalLikes: 0,
  pendingClaims: 0,
  claimedClaims: 0,
  declinedClaims: 0,
  unansweredAnnotations: 0,
})

const stats = computed(() => ({
  totalLikes: props.totalLikes,
  pendingClaims: props.pendingClaims,
  claimedClaims: props.claimedClaims,
  declinedClaims: props.declinedClaims,
  unansweredAnnotations: props.unansweredAnnotations,
}))
</script>
