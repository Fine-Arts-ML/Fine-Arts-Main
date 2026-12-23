<script setup lang="ts">
/**
 * File Coverage Indicator
 *
 * Three fixed segments telling the operator at a glance whether a picture has
 * TAGS, a CAPTION and a DESCRIPTION. Position is the meaning: segment 1 is
 * always tags, 2 caption, 3 description — wherever the indicator appears.
 *
 * ONE COMPONENT, TWO SHAPES
 * -------------------------
 *   underline  a rule beneath a filename (tree rows)
 *   tabs       the same rule along a card's bottom edge, overhanging it
 *
 * Both are the same three segments in the same order and the same colours, so
 * an operator learns the encoding once. The shapes differ because the surfaces
 * differ: a tree row has a filename to underline, a card has no visible
 * filename at all (its name is a hover tooltip), so the segments hang off the
 * bottom edge like index tabs.
 *
 * WHY CSS VARIABLES AND NOT TAILWIND UTILITY CLASSES
 * --------------------------------------------------
 * Colours come from --coverage-* in assets/css/global.css. Tailwind's scanner
 * does not read src/lib/, so a class name held there would be purged; and
 * building one at runtime (`bg-${color}-500`) is purged even from a scanned
 * file. Inline styles sidestep both. See lib/pipeline-colors.ts.
 *
 * ACCESSIBILITY
 * -------------
 * Colour must not be the only signal. Each segment carries a title and an
 * aria-label, and the wrapper summarises all three for screen readers.
 */
import { computed } from 'vue'
import {
  COVERAGE_COLOR_VARS,
  COVERAGE_EMPTY_COLOR,
  COVERAGE_LABELS,
  COVERAGE_SEGMENT_ORDER,
  coverageCount,
  hasPipeline,
  type FileCoverage,
} from '~/lib/pipeline-colors'

interface Props {
  coverage: FileCoverage | null | undefined
  /**
   * 'underline' sits under a filename; 'tabs' hangs off a card's bottom edge.
   * Default 'underline', which is the common case.
   */
  variant?: 'underline' | 'tabs'
  /** Segment thickness. Tree rows are tighter than cards. */
  thickness?: 'sm' | 'md'
}

const props = withDefaults(defineProps<Props>(), {
  variant: 'underline',
  thickness: 'sm',
})

/**
 * A file with none of the three draws NOTHING.
 *
 * An empty track would read as "loaded but blank" and would add height to rows
 * that have nothing to report, so the whole indicator is omitted instead.
 */
const hasAny = computed(() => coverageCount(props.coverage) > 0)

const height = computed(() => (props.thickness === 'md' ? 'h-1.5' : 'h-[3px]'))

/**
 * One entry per segment, in fixed order, with its colour and label resolved.
 *
 * Built once per render so the template stays a simple v-for and the
 * "covered / not covered" decision lives in exactly one place.
 */
const segments = computed(() =>
  COVERAGE_SEGMENT_ORDER.map(kind => ({
    kind,
    covered: hasPipeline(props.coverage, kind),
    color: hasPipeline(props.coverage, kind)
      ? COVERAGE_COLOR_VARS[kind]
      : COVERAGE_EMPTY_COLOR,
    label: COVERAGE_LABELS[kind],
  }))
)

/** Screen-reader summary, e.g. "Has tags and description". */
const summary = computed(() => {
  const present = segments.value.filter(s => s.covered).map(s => s.label.toLowerCase())
  if (present.length === 0) return 'No tags, caption or description'
  if (present.length === 1) return `Has ${present[0]}`
  return `Has ${present.slice(0, -1).join(', ')} and ${present[present.length - 1]}`
})
</script>

<template>
  <!--
    Block-level `flex`, NOT `inline-flex`, for the underline variant.
    An inline-level box sits on the text baseline and drags the descender space
    of the line with it, which made the filename sit above the row's centre once
    this was added beside a thumbnail. Block-level removes that entirely.
  -->
  <!--
    Two different elements, because the two variants need different layout.

    `underline` is a <span> so it can sit inline beneath a filename.
    `tabs` is a <div> because it is a ROW of the card's flex column: a span in a
    flex column is still an inline box, and `height` does not apply to one, so the
    track collapsed and the rule sat crooked against the image.
  -->
  <div
    v-if="hasAny && variant === 'tabs'"
    class="coverage-tabs"
    role="img"
    :aria-label="summary"
  >
    <span class="flex w-full overflow-hidden" :class="[height, 'rounded-sm']">
      <span
        v-for="seg in segments"
        :key="seg.kind"
        class="flex-1"
        :style="{ backgroundColor: seg.color }"
        :title="`${seg.label}: ${seg.covered ? 'yes' : 'no'}`"
        :aria-label="`${seg.label}: ${seg.covered ? 'yes' : 'no'}`"
      />
    </span>
  </div>

  <span
    v-else-if="hasAny"
    class="flex w-full"
    role="img"
    :aria-label="summary"
  >
    <!--
      The track. `overflow-hidden` rounds the outer corners so the tabs read as
      one strip rather than three loose bars; each child is a fixed third, which
      is what keeps position meaningful.
    -->
    <span class="flex w-full overflow-hidden rounded-full" :class="height">
      <span
        v-for="seg in segments"
        :key="seg.kind"
        class="flex-1"
        :style="{ backgroundColor: seg.color }"
        :title="`${seg.label}: ${seg.covered ? 'yes' : 'no'}`"
        :aria-label="`${seg.label}: ${seg.covered ? 'yes' : 'no'}`"
      />
    </span>
  </span>
</template>

<style scoped>
/**
 * The 'tabs' variant is a true UNDERSCORE: its own row beneath the card's image,
 * spanning the full width, taking pixels AWAY from the image rather than covering it.
 *
 * WHY IT IS IN NORMAL FLOW
 * ------------------------
 * Two earlier attempts positioned it absolutely inside the card — `bottom: -3px`,
 * then `bottom: 0`. Both put it over the picture, and neither could have done
 * otherwise: the image is `absolute inset-0`, so anything absolutely positioned in
 * that card is by definition on top of it. Tuning the offset was the wrong lever.
 *
 * In normal flow the indicator is a flex row of the card, so the IMAGE SHRINKS to
 * make room. Nothing is occluded — the artwork is never covered, it is simply
 * given a few pixels less height.
 *
 * `flex-shrink: 0` matters: without it the rule is compressed to nothing whenever
 * the card's fixed aspect-square height is contested.
 */
.coverage-tabs {
  position: static;
  width: 100%;
  flex-shrink: 0;
  pointer-events: none;
}
</style>