import { cva, type VariantProps } from 'class-variance-authority';

/** A framed list of rows, each a label and what it holds, split by hairlines. */
export const detailListClass = 'flex min-w-0 flex-col divide-y divide-border overflow-hidden rounded-lg border border-border bg-card';

export const detailRowVariants = cva('flex min-w-0 px-4 py-3', {
  variants: {
    layout: {
      /** The label beside its value: short facts, such as when and where. */
      columns: 'flex-col gap-1 sm:flex-row sm:items-start sm:gap-4',
      /** The label over its value: answers, and anything that runs to a few lines. */
      stacked: 'flex-col gap-1.5',
    },
  },
  defaultVariants: { layout: 'columns' },
});

export const detailLabelVariants = cva('flex min-w-0 items-center gap-2 text-sm text-foreground-muted', {
  variants: {
    layout: {
      columns: 'sm:w-36 sm:shrink-0',
      stacked: 'font-medium',
    },
  },
  defaultVariants: { layout: 'columns' },
});
export const detailIconClass = 'shrink-0 text-foreground-subtle';

export const detailValueVariants = cva('flex min-w-0 flex-1 flex-col gap-1 break-words text-foreground', {
  variants: {
    layout: {
      columns: 'text-sm',
      // Words someone wrote keep their own line breaks.
      stacked: 'text-base whitespace-pre-line',
    },
  },
  defaultVariants: { layout: 'columns' },
});
export const detailHelpClass = 'text-sm whitespace-normal text-foreground-muted';

export type DetailListVariants = VariantProps<typeof detailRowVariants>;
