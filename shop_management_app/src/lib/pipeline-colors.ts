/**
 * Pipeline coverage colours — the single source of truth.
 *
 * Three classification pipelines attach metadata to a picture, and every
 * surface that reports "does this file have any of them?" has to agree on
 * which colour means which pipeline:
 *
 *   TAGS         → blue
 *   CAPTION      → teal
 *   DESCRIPTION  → purple
 *
 * The mapping is taken from the Tags / Caption / Desc badges in
 * `pages/tags-and-tagging/review-data.vue`, which were already consistent.
 * The generator's per-pipeline pills previously disagreed with them
 * (tags=purple, desc=blue) and were corrected to match.
 *
 * WHY CSS VARIABLES AND NOT TAILWIND CLASS NAMES
 * ----------------------------------------------
 * The values live in `assets/css/global.css` as `--coverage-*` and are
 * applied through inline styles, NOT as Tailwind utilities. This is not a
 * style preference — it is a build constraint.
 *
 * `@nuxtjs/tailwindcss` builds its content globs from a fixed list of
 * directories: components, layouts, plugins, pages and the app/error roots
 * (see the `content.files` array in that module's dist). `src/lib/` is NOT
 * in that list, so the scanner never reads this file. A class name written
 * here would be purged from the production CSS even when spelled out in
 * full — and the failure is silent: the markup renders, the colours just
 * do not appear.
 *
 * So: if you are tempted to add `bg-blue-500` to this table, put the colour
 * in global.css and reference the variable instead.
 */

/** The three classification pipelines, in the order their segments appear. */
export type PipelineKind = 'tags' | 'caption' | 'description'

/**
 * Fixed left-to-right segment order.
 *
 * The position is what makes the indicator readable at a glance — segment 1
 * is always tags, wherever it appears. Do not reorder without expecting
 * operators to have learned the old positions.
 */
export const COVERAGE_SEGMENT_ORDER: readonly PipelineKind[] = [
  'tags',
  'caption',
  'description',
] as const

/**
 * Human labels. Kept with the colour because a legend, a tooltip and a
 * filter pill should never spell the same pipeline three different ways.
 */
export const COVERAGE_LABELS: Record<PipelineKind, string> = {
  tags: 'Tags',
  caption: 'Caption',
  description: 'Description',
}

/** Short forms, for pills where the full word will not fit. */
export const COVERAGE_SHORT_LABELS: Record<PipelineKind, string> = {
  tags: 'Tags',
  caption: 'Cap',
  description: 'Desc',
}

/**
 * The CSS custom property carrying each pipeline's colour.
 *
 * Defined for both light and dark in global.css. The hues are constant
 * across themes and only the lightness moves, so a colour means the same
 * pipeline whichever theme is active.
 */
export const COVERAGE_COLOR_VARS: Record<PipelineKind, string> = {
  tags: 'var(--coverage-tags)',
  caption: 'var(--coverage-caption)',
  description: 'var(--coverage-description)',
}

/** Faint track shown for a pipeline a file does NOT have. */
export const COVERAGE_EMPTY_COLOR = 'var(--coverage-empty)'

/** Per-pipeline metadata a picture may or may not have. */
export interface FileCoverage {
  hasTags: boolean
  hasCaption: boolean
  hasDescription: boolean
}

/** The boolean a pipeline reads off a coverage record. */
export type CoverageKey = Record<PipelineKind, keyof FileCoverage>

export const COVERAGE_KEYS: CoverageKey = {
  tags: 'hasTags',
  caption: 'hasCaption',
  description: 'hasDescription',
}

/** Everything false — the neutral starting point before a fetch lands. */
export const NO_COVERAGE: FileCoverage = {
  hasTags: false,
  hasCaption: false,
  hasDescription: false,
}

/** True when the file has at least one of the three. */
export function hasAnyCoverage(coverage: FileCoverage | null | undefined): boolean {
  if (!coverage) return false
  return coverage.hasTags || coverage.hasCaption || coverage.hasDescription
}

/**
 * How many of the three a file has.
 *
 * Used to decide whether an indicator is worth drawing at all: a file with
 * none renders no segments, rather than an empty track that would read as
 * "loaded but blank".
 */
export function coverageCount(coverage: FileCoverage | null | undefined): number {
  if (!coverage) return 0
  return [coverage.hasTags, coverage.hasCaption, coverage.hasDescription]
    .filter(Boolean).length
}

/**
 * The coverage booleans for one pipeline.
 *
 * Named rather than indexing `coverage[key]` at every call site, so the
 * PipelineKind → column mapping is written once.
 */
export function hasPipeline(coverage: FileCoverage | null | undefined, kind: PipelineKind): boolean {
  if (!coverage) return false
  return Boolean(coverage[COVERAGE_KEYS[kind]])
}