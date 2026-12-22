/**
 * Shared generator options + prompt resolution for the three AI generation
 * pipelines (tags, descriptions, captions).
 *
 * Why this file exists: the three generation endpoints each used to carry their
 * own hardcoded system prompt and their own hand-rolled clamping, and the tags
 * page duplicated the tag prompt client-side. That is the same "logic repeated
 * across near-identical copies where one copy diverges" pattern that produced
 * several bugs recorded in plans/APP-DOCUMENTATION-AND-FINDINGS.md. Everything
 * pipeline-specific now lives in ONE table (`PIPELINE_PROFILES`) which is read
 * by both the endpoints and the `generation-defaults` endpoint that feeds the UI.
 *
 * Precedence for every numeric option mirrors `aiSettings.ts`:
 *   per-run request body  →  global AI settings (App Settings → AI Settings)  →  pipeline profile default
 *
 * See plans/generator-options-redesign.md for the full design.
 */

export type PipelineKind = 'tags' | 'descriptions' | 'captions'

/**
 * Per-pipeline bounds and defaults. `quantity` is the one control that defines
 * each pipeline's output shape, so it is renamed per pipeline rather than shared:
 *   tags        → how many tags a picture may receive
 *   descriptions → how many sentences the paragraph may run
 *   captions    → how long the title may be (captions ARE titles, so chars, not words)
 */
export interface PipelineProfile {
  /** Human label for the quantity slider, e.g. "Max Tags per Picture" */
  quantityLabel: string
  /** Unit shown next to the slider value, e.g. "tags" / "sentences" / "characters" */
  quantityUnit: string
  quantity: { min: number; max: number; step: number; default: number }
  temperature: { min: number; max: number; step: number; default: number }
  maxTokens: { min: number; max: number; step: number; default: number }
  thinking: { default: boolean; hint: string }
}

export const PIPELINE_PROFILES: Record<PipelineKind, PipelineProfile> = {
  tags: {
    quantityLabel: 'Max Tags per Picture',
    quantityUnit: 'tags',
    quantity: { min: 1, max: 40, step: 1, default: 20 },
    temperature: { min: 0, max: 1, step: 0.1, default: 0.1 },
    // Output ceiling only. Large images consume a lot of input tokens, and the
    // previous 4000 cap truncated thinking-model output mid-list.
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

/** Temperature range shared by every pipeline (0..1 is the practical range). */
export const TEMPERATURE_RANGE = { min: 0, max: 1, step: 0.1 }

// ---------------------------------------------------------------------------
// Default system prompts — the ONLY copies in the codebase.
// `{{quantity}}` is replaced at resolve time with the clamped operator value.
// ---------------------------------------------------------------------------

/**
 * The three prompt layers.
 *
 * WHY THEY ARE SEPARATE
 * The custom-prompt box used to replace the ENTIRE instruction set, which also
 * replaced the output contract the server's parser depends on. A non-technical
 * operator writing "describe the mood" would silently stop the model from
 * returning a semicolon-separated tag list, and the endpoint would parse garbage.
 *
 * So a prompt is now assembled from three fixed layers, and the operator only
 * ever edits layer 2:
 *
 *   1. ROLE + OUTPUT FORMAT  — server-owned, always appended, never editable.
 *                              The parser (semicolon split for tags, plain text
 *                              for descriptions, applyLengthGuard for captions)
 *                              is a contract with this layer.
 *   2. CONTENT GUIDANCE      — operator-editable. Default when left empty.
 *   3. LENGTH                — server-owned, derived from the quantity slider.
 *
 * `{{quantity}}` is only ever interpolated into the guidance layer, so a custom
 * prompt that mentions no numbers still gets the right length via layer 3.
 */

/** Layer 1 — role framing. Fixed. */
const ROLE_INSTRUCTIONS: Record<PipelineKind, string> = {
  tags: 'You are an expert art tagging assistant. Analyze the provided image and return relevant tags for cataloging artwork and photographs.',
  descriptions:
    'You are an expert art description writer. Analyze the provided image and write a descriptive paragraph that captures the essence of the artwork or photograph.',
  captions:
    'You are an expert art title writer. Analyze the provided image and write ONE short title for it.',
}

/**
 * Layer 1b — the output contract. Fixed, and NOT overridable: this is what the
 * endpoint's parser relies on. Appended after the guidance layer so it always
 * wins, even if the operator's text says something else.
 */
const OUTPUT_FORMAT_INSTRUCTIONS: Record<PipelineKind, string> = {
  tags: `Output Format (mandatory):
- Return tags as a semicolon-separated list ONLY, e.g. "portrait ; oil painting ; warm tones"
- Use lowercase for all tags
- Use multi-word tags separated by spaces (e.g., "oil painting", "landscape view")
- Do NOT include any additional text, explanations, markdown, brackets or quotes
- Return the raw tag string and nothing else`,

  descriptions: `Output Format (mandatory):
- Return only the description paragraph as plain prose
- Do NOT include any prefix, suffix, headings, markdown or lists
- Do NOT return tags or semicolon-separated keywords`,

  captions: `Output Format (mandatory):
- Return ONLY the title text — no quotes, no trailing full stop
- No prefix such as "Title:", no markdown, no explanations`,
}

/** Layer 3 — length constraint, derived from the quantity slider. Fixed. */
function lengthInstruction(kind: PipelineKind, quantity: number): string {
  switch (kind) {
    case 'tags':
      return `Length (mandatory): generate exactly ${quantity} tags — no more, no fewer.`
    case 'descriptions':
      return `Length (mandatory): write at most ${quantity} sentences.`
    case 'captions':
      return `Length (mandatory): the title must be at most ${quantity} characters.`
  }
}

/**
 * Layer 2 — the DEFAULT content guidance. This is what the operator overrides,
 * and what the textarea shows as its placeholder.
 */
const DEFAULT_GUIDANCE: Record<PipelineKind, string> = {
  tags: `Guidelines:
- Consider: subject matter, artistic style, medium, colors, composition, lighting, mood, technique
- Tags should be specific and descriptive
- Write tags in English
- Include both broad categories and specific details

Example output:
portrait ; oil painting ; warm tones ; vibrant ; impressionist ; indoor lighting ; close-up ; expressive ; canvas art ; human subject`,

  descriptions: `Guidelines:
- Include: subject matter, artistic style, colors, composition, mood, and any notable details
- Use vivid, descriptive language
- Write in English
- Focus on what is visually present in the image
- Do not include tags, keywords or metadata — write natural prose`,

  captions: `Guidelines:
- A title, not a sentence: short, decisive and evocative — inspire rather than describe exhaustively
- Name the subject and, where useful, the style or mood
- Plain language, in English
- No hashtags, no keywords, no tags, no lists
- Do not mention that it is AI-generated`,
}

/**
 * Backwards-compatible exports: the full default prompt as the server would send
 * it. Used as the placeholder in the UI so the operator sees the whole picture.
 */
export const DEFAULT_TAG_PROMPT = buildDefaultPrompt('tags', 20)
export const DEFAULT_DESCRIPTION_PROMPT = buildDefaultPrompt('descriptions', 6)
export const DEFAULT_CAPTION_PROMPT = buildDefaultPrompt('captions', 60)

/** The editable part of each default prompt, shown as guidance in the UI. */
export const DEFAULT_GUIDANCE_PROMPTS: Record<PipelineKind, string> = DEFAULT_GUIDANCE

function buildDefaultPrompt(kind: PipelineKind, quantity: number): string {
  return [ROLE_INSTRUCTIONS[kind], DEFAULT_GUIDANCE[kind], lengthInstruction(kind, quantity), OUTPUT_FORMAT_INSTRUCTIONS[kind]].join('\n\n')
}

/** Hard ceiling for hand-written captions; also the top of the generator slider. */
export const MAX_CAPTION_LENGTH_HARD = 255

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

/** Coerce a request value to a finite number, or undefined when absent/invalid. */
function num(value: unknown): number | undefined {
  if (value === undefined || value === null || value === '') return undefined
  const n = Number(value)
  return Number.isFinite(n) ? n : undefined
}

export interface RunLimits {
  quantity: number
  temperature: number
  maxTokens: number
  thinkingEnabled: boolean
}

export interface ResolveRunOptions {
  /** Operator-supplied quantity (max_tags / max_sentences / max_chars). */
  quantity?: unknown
  temperature?: unknown
  maxTokens?: unknown
  thinkingEnabled?: unknown
  /** Global AI settings, used as the fallback for temperature and max tokens. */
  aiSettings: { temperature: number; maxTokens: number }
}

/**
 * Resolve the effective run limits for one pipeline.
 *
 * Note the explicit `undefined` checks: `value || fallback` would drop a
 * legitimate `0` temperature, which is exactly the bug the descriptions
 * endpoint had (`temperature || reqTemperature`).
 */
export function resolveRunLimits(kind: PipelineKind, options: ResolveRunOptions): RunLimits {
  const profile = PIPELINE_PROFILES[kind]

  const quantityRaw = num(options.quantity)
  const temperatureRaw = num(options.temperature)
  const maxTokensRaw = num(options.maxTokens)
  const thinkingRaw = options.thinkingEnabled

  return {
    quantity: clamp(
      quantityRaw ?? profile.quantity.default,
      profile.quantity.min,
      profile.quantity.max
    ),
    temperature: clamp(
      temperatureRaw ?? options.aiSettings.temperature ?? profile.temperature.default,
      profile.temperature.min,
      profile.temperature.max
    ),
    maxTokens: clamp(
      maxTokensRaw ?? options.aiSettings.maxTokens ?? profile.maxTokens.default,
      profile.maxTokens.min,
      profile.maxTokens.max
    ),
    thinkingEnabled:
      typeof thinkingRaw === 'boolean' ? thinkingRaw : profile.thinking.default,
  }
}

/**
 * Build the system prompt for one pipeline by ASSEMBLING the fixed layers around
 * the operator's content guidance.
 *
 * The custom prompt only ever substitutes the GUIDANCE layer. Role, length and
 * output format are always appended by the server, so a non-technical operator
 * cannot accidentally break the contract the endpoint's parser depends on
 * (semicolon-split tags, plain-text description, length-guarded title).
 *
 * Order matters: the output-format block comes LAST so it wins even if the
 * operator's text contradicts it.
 */
export function buildSystemPrompt(
  kind: PipelineKind,
  limits: Pick<RunLimits, 'quantity'>,
  customPrompt?: string
): string {
  const trimmed = (customPrompt || '').trim()
  // Empty/whitespace input falls back to the built-in guidance — never to nothing.
  const guidance = trimmed || DEFAULT_GUIDANCE[kind]

  return [
    ROLE_INSTRUCTIONS[kind],
    guidance,
    lengthInstruction(kind, limits.quantity),
    OUTPUT_FORMAT_INSTRUCTIONS[kind],
  ].join('\n\n')
}

/**
 * The per-run instruction sent as the user turn, alongside the image.
 * Custom prompts do not replace this: the model still has to be told what to do
 * with the picture it just received.
 */
export function buildUserInstruction(
  kind: PipelineKind,
  limits: Pick<RunLimits, 'quantity'>
): string {
  switch (kind) {
    case 'tags':
      return `Analyze this image and generate tags. Return up to ${limits.quantity} tags as a semicolon-separated list.`
    case 'descriptions':
      return `Analyze this image and write a description paragraph of at most ${limits.quantity} sentences.`
    case 'captions':
      return `Analyze this image and write one short title of at most ${limits.quantity} characters.`
  }
}

/** Attach the provider-specific thinking flag when reasoning is enabled. */
export function applyThinkingFlag(payload: Record<string, any>, enabled: boolean): void {
  if (!enabled) return
  // Provider-specific: some OpenAI-compatible servers accept a top-level or
  // extra `thinking` flag. Sent unconditionally-when-enabled, as before.
  payload.extra_body = { thinking: true }
}

/**
 * Clean a generated title: collapse whitespace, drop leading labels/quotes and
 * trailing punctuation, then truncate on a word boundary to the operator's limit.
 *
 * The limit is the operator's slider value (default 60, hard max 255) — it used
 * to be a hardcoded 120. Nothing in the database constrains caption length
 * (`bre_captions.caption` is plain TEXT), so this is a style guard on generated
 * output only; hand-written captions keep their own 3–255 validation.
 */
export function applyLengthGuard(raw: string, limit: number): string {
  const max = clamp(Math.round(limit), 1, MAX_CAPTION_LENGTH_HARD)
  let text = (raw || '').trim()

  // Collapse newlines / repeated spaces into single spaces
  text = text.replace(/\s+/g, ' ')

  // Drop a leading label like `Caption:` / `Title:`
  text = text.replace(/^(caption|title|name|image caption|title of the image)\s*:\s*/i, '')

  // Strip surrounding quotes / brackets
  text = text.replace(/^["'“”‘’(\[]+/, '').replace(/["'“”‘’)\]]+$/, '')

  // Remove trailing full stops / semicolon-list remnants
  text = text.replace(/[.;,]+$/, '')

  if (text.length > max) {
    const truncated = text.slice(0, max)
    const lastSpace = truncated.lastIndexOf(' ')
    // Only break on a word when it does not leave a stub behind
    text = (lastSpace > max * 0.6 ? truncated.slice(0, lastSpace) : truncated).trim()
  }

  return text.trim()
}

/**
 * Everything the generator UI needs to render its sliders, placeholders and the
 * "what the server always enforces" note.
 *
 * `guidancePrompts` is the EDITABLE layer (the textarea placeholder).
 * `outputFormatNotes` tells the UI what it must NOT let the operator override,
 * so the helper text can state the contract instead of implying the whole prompt
 * is theirs.
 */
export function getGenerationDefaults() {
  return {
    temperatureRange: TEMPERATURE_RANGE,
    pipelines: PIPELINE_PROFILES,
    defaultPrompts: {
      tags: DEFAULT_TAG_PROMPT,
      descriptions: DEFAULT_DESCRIPTION_PROMPT,
      captions: DEFAULT_CAPTION_PROMPT,
    },
    guidancePrompts: DEFAULT_GUIDANCE_PROMPTS,
    outputFormatNotes: {
      tags: 'Tags are always returned as a semicolon-separated list, lowercase.',
      descriptions: 'The description is always returned as a plain prose paragraph.',
      captions: 'The title is always returned as plain text, length-capped by the slider.',
    },
    maxCaptionLength: MAX_CAPTION_LENGTH_HARD,
  }
}
