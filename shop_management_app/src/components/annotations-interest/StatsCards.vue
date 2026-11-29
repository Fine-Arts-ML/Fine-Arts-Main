<!-- Stats Table for Annotations & Interest Dashboard -->
<template>
  <div class="bg-card border border-border rounded-lg p-3 mb-4">
    <div class="grid grid-cols-3 gap-3">
      <!-- Likes -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Likes</span>
        <span class="text-xl font-bold text-pink-500">{{ stats.totalLikes }}</span>
      </div>
      <!-- Pending Claims -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Pending Claims</span>
        <span class="text-xl font-bold text-yellow-500">{{ stats.pendingClaims }}</span>
      </div>
    
      <!-- Unanswered -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Unanswered</span>
        <span class="text-xl font-bold text-blue-500">{{ stats.unansweredAnnotations }}</span>
      </div>
      <!-- Declined -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Declined</span>
        <span class="text-xl font-bold text-red-500">{{ stats.declinedClaims }}</span>
      </div>
        <!-- Claimed -->
      <div class="flex flex-col">
        <span class="text-xs text-muted-foreground font-medium">Claimed</span>
        <span class="text-xl font-bold text-green-500">{{ stats.claimedClaims }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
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
