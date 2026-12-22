/**
 * Per-pipeline generation options for the Tags & Descriptions Generator.
 *
 * Why this exists: the page used to keep five `tag*` refs in the component and
 * send them only to the tags endpoint, so descriptions and captions had no
 * reachable options at all. The three pipelines now share ONE option shape with
 * per-pipeline profiles, and the shape lives here so it survives navigation
 * between the pipeline pages (Scan Files → Generator → Review → back).
 *
 * Persistence is `sessionStorage` (per browser tab), NOT the database: these are
 * per-run options by product decision (2026-12-19 — global LLM config belongs to
 * App Settings → AI Settings). Bounds/defaults come from the server
 * (`/api/settings/rag-index/generation-defaults`) so the sliders and the API
 * clamps can never disagree; the local fallback below only covers the first paint.
 */

export type PipelineKind = 'tags' | 'descriptions' | 'captions'

// Keep the runtime list and the type derived from ONE source of literals.
const PIPELINE_KINDS = ['tags', 'descriptions', 'captions'] as const satisfies readonly PipelineKind[]

export interface PipelineBounds {
  min: number
  max: number
  step: number
  default: number
}

export interface PipelineProfile {
  quantityLabel: string
  quantityUnit: string
  quantity: PipelineBounds
  temperature: PipelineBounds
  maxTokens: PipelineBounds
  thinking: { default: boolean; hint: string }
}

export interface PipelineOptions {
  /** tags: max tags · descriptions: max sentences · captions: max title chars */
  quantity: number
  temperature: number
  maxTokens: number
  thinkingEnabled: boolean
  /** '' means "use the built-in prompt" */
  customPrompt: string
}

/** Mirrors PIPELINE_PROFILES on the server; replaced by the fetched profile on mount. */
export const FALLBACK_PROFILES: Record<PipelineKind, PipelineProfile> = {
  tags: {
    quantityLabel: 'Max Tags per Picture',
    quantityUnit: 'tags',
    quantity: { min: 1, max: 40, step: 1, default: 20 },
    temperature: { min: 0, max: 1, step: 0.1, default: 0.1 },
    maxTokens: { min: 50, max: 100000, step: 50, default: 30000 },
    thinking: { default: true, hint: 'Use extended reasoning for better tags' },
  },
  descriptions: {
    quantityLabel: 'Max Sentences per Picture',
    quantityUnit: 'sentences',
    quantity: { min: 2, max: 16, step: 1, default: 6 },
    temperature: { min: 0, max: 1, step: 0.1, default: 0.1 },
    maxTokens: { min: 50, max: 100000, step: 50, default: 30000 },
    thinking: { default: true, hint: 'Use extended reasoning for richer descriptions' },
  },
  captions: {
    quantityLabel: 'Max Title Length',
    quantityUnit: 'characters',
    quantity: { min: 10, max: 255, step: 5, default: 60 },
    temperature: { min: 0, max: 1, step: 0.1, default: 0.1 },
    maxTokens: { min: 50, max: 100000, step: 50, default: 30000 },
    thinking: { default: true, hint: 'Use extended reasoning for more evocative titles' },
  },
}

export const PIPELINE_TABS: Array<{ id: PipelineKind; label: string }> = [
  { id: 'tags', label: 'Tag' },
  { id: 'descriptions', label: 'Description' },
  { id: 'captions', label: 'Caption' },
]

const STORAGE_KEY = 'generatorOptions.v1'

interface PersistedState {
  options: Record<PipelineKind, PipelineOptions>
  activeTab: PipelineKind
}

function optionsFromProfiles(profiles: Record<PipelineKind, PipelineProfile>): Record<PipelineKind, PipelineOptions> {
  const build = (kind: PipelineKind): PipelineOptions => ({
    quantity: profiles[kind].quantity.default,
    temperature: profiles[kind].temperature.default,
    maxTokens: profiles[kind].maxTokens.default,
    thinkingEnabled: profiles[kind].thinking.default,
    customPrompt: '',
  })
  return {
    tags: build('tags'),
    descriptions: build('descriptions'),
    captions: build('captions'),
  }
}

export function useGeneratorOptions() {
  // `useState` and `$fetch` are Nuxt auto-imports — call them directly, exactly
  // like every other composable in this repo (see useTagPipeline.ts). Do NOT
  // reach for `globalThis.useState`: Nuxt does not put it there, so the page
  // throws "useState is not a function" during setup and never mounts.
  // Placeholder until the profile fetch lands; overwritten by `loadProfiles()`.
  const profiles = useState<Record<PipelineKind, PipelineProfile>>(
    'generator.profiles',
    () => FALLBACK_PROFILES
  )

  const options = useState<Record<PipelineKind, PipelineOptions>>(
    'generator.options',
    () => optionsFromProfiles(FALLBACK_PROFILES)
  )

  const activeTab = useState<PipelineKind>('generator.activeTab', () => 'tags')
  const cardExpanded = useState<boolean>('generator.cardExpanded', () => true)
  const profilesLoaded = useState<boolean>('generator.profilesLoaded', () => false)

  /** True once the server profiles have replaced the fallback bounds. */
  function isReady(): boolean {
    return profilesLoaded.value
  }

  function clampToProfile(kind: PipelineKind): void {
    const profile = profiles.value[kind]
    const current = options.value[kind]
    const clampBound = (value: number, bound: PipelineBounds): number => {
      const stepped = Math.max(bound.min, Math.min(bound.max, value))
      return Math.round(stepped / bound.step) * bound.step
    }
    options.value = {
      ...options.value,
      [kind]: {
        ...current,
        quantity: clampBound(current.quantity, profile.quantity),
        temperature: Number(clampBound(current.temperature, profile.temperature).toFixed(2)),
        maxTokens: clampBound(current.maxTokens, profile.maxTokens),
      },
    } as Record<PipelineKind, PipelineOptions>
  }

  /**
   * Load server profiles + restore any persisted session state.
   * Called on page mount; safe to call repeatedly.
   */
  async function loadProfiles(): Promise<void> {
    try {
      const data: any = await $fetch('/api/settings/rag-index/generation-defaults')
      if (data?.pipelines) {
        profiles.value = {
          tags: data.pipelines.tags,
          descriptions: data.pipelines.descriptions,
          captions: data.pipelines.captions,
        }
        // Rebuild defaults for any pipeline the operator never touched, then
        // re-clamp restored values against the authoritative bounds.
        const fresh = optionsFromProfiles(profiles.value)
        const restored = restoreFromSession()
        options.value = (restored?.options ?? fresh) as Record<PipelineKind, PipelineOptions>
        PIPELINE_KINDS.forEach(clampToProfile)
      }
    } catch (error) {
      console.error('[generatorOptions] Could not load generation defaults, using fallbacks:', error)
    } finally {
      profilesLoaded.value = true
    }
  }

  function restoreFromSession(): PersistedState | null {
    if (typeof window === 'undefined') return null
    try {
      const raw = window.sessionStorage.getItem(STORAGE_KEY)
      if (!raw) return null
      const parsed = JSON.parse(raw) as Partial<PersistedState>
      if (!parsed?.options) return null

      const merged = { ...optionsFromProfiles(profiles.value) }
      for (const kind of PIPELINE_KINDS) {
        const stored = parsed.options[kind]
        if (stored && typeof stored === 'object') {
          merged[kind] = {
            quantity: Number(stored.quantity) || merged[kind].quantity,
            temperature: Number.isFinite(Number(stored.temperature))
              ? Number(stored.temperature)
              : merged[kind].temperature,
            maxTokens: Number(stored.maxTokens) || merged[kind].maxTokens,
            thinkingEnabled:
              typeof stored.thinkingEnabled === 'boolean'
                ? stored.thinkingEnabled
                : merged[kind].thinkingEnabled,
            customPrompt: typeof stored.customPrompt === 'string' ? stored.customPrompt : '',
          }
        }
      }

      const tab = parsed.activeTab
      if (tab === 'tags' || tab === 'descriptions' || tab === 'captions') {
        activeTab.value = tab
      }

      return { options: merged, activeTab: activeTab.value }
    } catch (error) {
      console.warn('[generatorOptions] Could not restore session options:', error)
      return null
    }
  }

  function persist(): void {
    if (typeof window === 'undefined') return
    try {
      const payload: PersistedState = {
        options: options.value,
        activeTab: activeTab.value,
      }
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
    } catch (error) {
      // Storage can be unavailable (private mode / quota); options still work in-memory.
      console.warn('[generatorOptions] Could not persist options:', error)
    }
  }

  function updateOption<K extends keyof PipelineOptions>(
    kind: PipelineKind,
    key: K,
    value: PipelineOptions[K]
  ): void {
    options.value = {
      ...options.value,
      [kind]: { ...options.value[kind], [key]: value },
    }
    clampToProfile(kind)
    persist()
  }

  function resetPipeline(kind: PipelineKind): void {
    const profile = profiles.value[kind]
    options.value = {
      ...options.value,
      [kind]: {
        quantity: profile.quantity.default,
        temperature: profile.temperature.default,
        maxTokens: profile.maxTokens.default,
        thinkingEnabled: profile.thinking.default,
        customPrompt: '',
      },
    }
    persist()
  }

  /** True when any field deviates from the profile default — drives the tab chip. */
  function isCustomized(kind: PipelineKind): boolean {
    const profile = profiles.value[kind]
    const current = options.value[kind]
    return (
      current.quantity !== profile.quantity.default ||
      current.temperature !== profile.temperature.default ||
      current.maxTokens !== profile.maxTokens.default ||
      current.thinkingEnabled !== profile.thinking.default ||
      current.customPrompt.trim().length > 0
    )
  }

  /**
   * Build the request body for one pipeline.
   *
   * `custom_prompt` is OMITTED when empty. The previous client sent
   * `customPrompt + FORMAT_INSTRUCT || DEFAULT + FORMAT_INSTRUCT`, and because
   * concatenation binds tighter than `||` an empty prompt became a truthy
   * format-only string — the server default was never used. The server now
   * resolves custom-vs-default and appends the format rules itself.
   */
  function buildRequestBody(kind: PipelineKind, fileIds: Array<string | number>): Record<string, any> {
    const profile = profiles.value[kind]
    const current = options.value[kind]

    const body: Record<string, any> = {
      file_ids: fileIds,
      temperature: current.temperature,
      max_tokens: current.maxTokens,
      thinking_enabled: current.thinkingEnabled,
    }

    // Pipeline-specific quantity field name (keeps each endpoint's API readable)
    const quantityField =
      kind === 'tags' ? 'max_tags' : kind === 'descriptions' ? 'max_sentences' : 'max_chars'
    body[quantityField] = current.quantity

    // Only send a custom prompt when the operator actually wrote one
    if (current.customPrompt.trim().length > 0) {
      body.custom_prompt = current.customPrompt
    }

    // Bounds are echoed for server-side logging/verification only — the server
    // clamps against its own profile, so these are informational.
    body._profile = {
      quantity: profile.quantityLabel,
      maxTokens: profile.maxTokens.max,
    }

    return body
  }

  return {
    // State
    profiles,
    options,
    activeTab,
    cardExpanded,
    profilesLoaded,
    PIPELINE_TABS,
    // Actions
    loadProfiles,
    updateOption,
    resetPipeline,
    isCustomized,
    buildRequestBody,
    isReady,
  }
}
