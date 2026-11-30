import { cva, type VariantProps } from 'class-variance-authority';

export const timelineClass = 'flex min-w-0 flex-col';
export const timelineItemClass = 'group flex min-w-0 gap-3';
/** The rail: a dot for each moment, joined by a line to the next. */
export const timelineRailClass = 'flex w-3 shrink-0 flex-col items-center pt-1.5';
export const timelineDotVariants = cva('size-3 shrink-0 rounded-full border-2', {
  variants: {
    marker: {
      /** Where things stand now: the editor's orange. */
      current: 'border-brand-fill bg-brand-fill',
      default: 'border-border-strong bg-background-elevated',
    },
  },
  defaultVariants: { marker: 'default' },
});
export const timelineLineClass = 'mt-1 w-px flex-1 bg-border group-last:hidden';
export const timelineContentClass = 'flex min-w-0 flex-1 flex-col gap-2 pb-6 group-last:pb-0';
export const timelineHeadingClass = 'flex min-w-0 flex-wrap items-center gap-2 text-sm text-foreground-muted';
export const timelineBodyClass = 'flex min-w-0 flex-col gap-2 text-base text-foreground';

export type TimelineMarker = NonNullable<VariantProps<typeof timelineDotVariants>['marker']>;
