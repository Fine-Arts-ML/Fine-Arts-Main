<script setup lang="ts">
import { ref } from 'vue'

// NOTE: no route middleware here on purpose. `guest.global.ts` already
// redirects unauthenticated visitors to /login and guests to /guest.
// Adding `operator` on top would run the middleware's busy-wait on EVERY
// hard refresh — the exact race that caused the refresh-logout bug.

const activeFileTab = ref('overview')
</script>

<template>
  <div class="p-6">




  </div>
</template>
