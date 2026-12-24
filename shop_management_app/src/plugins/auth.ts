// Auth Plugin — intentionally empty.
//
// This file used to call `checkSession()` on every client load, which raced
// the SSR-resolved session and could overwrite it after hydration. The
// session is now resolved once during SSR; do not restore the call here.
// Full narrative: §10.1 of plans/APP-DOCUMENTATION-AND-FINDINGS.md.
export default defineNuxtPlugin(() => {
  // Intentionally empty.
})
