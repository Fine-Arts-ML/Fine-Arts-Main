/**
 * Generation Defaults API
 *
 * Returns the per-pipeline option profiles (slider ranges/defaults) and the
 * built-in system prompts, so the generator UI can render its three option tabs
 * without hardcoding a second copy of any bound or prompt.
 *
 * Single source: `PIPELINE_PROFILES` in server/utils/generationPrompts.ts — the
 * same table the three generation endpoints clamp against, so a slider bound can
 * never disagree with the clamp that enforces it.
 *
 * Any authenticated user may read it (the tags pipeline pages are role-gated by
 * the `tags-pipeline` middleware); it exposes no secrets — prompts and numbers only.
 */

import { getGenerationDefaults } from '~/server/utils/generationPrompts'

export default defineEventHandler(() => {
  return getGenerationDefaults()
})
