import { cva, type VariantProps } from 'class-variance-authority';

/** The card the table sits in, or none inside a `Card` that is its frame already. A table wider than the screen scrolls inside it. */
export const tableFrameVariants = cva('overflow-x-auto', {
  variants: { frame: { card: 'rounded-xl border border-border bg-card', none: '' } },
  defaultVariants: { frame: 'card' },
});

export const tableClass = 'w-full border-separate border-spacing-0 text-left text-base outline-none';

const align = {
  start: 'text-left',
  end: 'text-right',
} as const;

/** A column a narrow window leaves out, so the main ones have its width. */
const isSecondary = { true: 'hidden md:table-cell', false: '' } as const;

export const tableColumnVariants = cva(
  [
    'border-b border-border px-4 py-2.5 text-xs font-semibold whitespace-nowrap text-foreground-muted',
    'outline-none data-focus-visible:ring-2 data-focus-visible:ring-ring data-focus-visible:ring-inset',
    'data-allows-sorting:cursor-default data-hovered:text-foreground',
  ],
  { variants: { align, isSecondary }, defaultVariants: { align: 'start', isSecondary: false } },
);

export const tableColumnLabelClass = 'inline-flex items-center gap-1';

export const tableRowClass = [
  'group outline-none transition-colors motion-fast',
  'data-hovered:bg-background-secondary data-pressed:bg-background-tertiary',
  'data-focus-visible:ring-2 data-focus-visible:ring-ring data-focus-visible:ring-inset',
  // A row that opens something says so to the pointer.
  'data-href:cursor-pointer data-action:cursor-pointer',
].join(' ');

export const tableCellVariants = cva(
  'border-b border-border px-4 py-3 align-middle text-foreground outline-none group-last:border-b-0 data-focus-visible:ring-2 data-focus-visible:ring-ring data-focus-visible:ring-inset',
  { variants: { align, isSecondary, isSelect: { true: 'w-10 pr-0', false: '' } }, defaultVariants: { align: 'start', isSecondary: false, isSelect: false } },
);

/** The heading of the column of boxes that tick rows. */
export const tableSelectColumnClass = 'w-10 border-b border-border py-2.5 pr-0 pl-4 outline-none data-focus-visible:ring-2 data-focus-visible:ring-ring data-focus-visible:ring-inset';
export const tableCheckboxClass = 'group/box inline-flex cursor-default items-center';
export const tableCheckboxBoxClass = [
  'flex size-4 shrink-0 items-center justify-center rounded-sm border border-input-border bg-input text-primary-foreground',
  'transition-colors motion-fast',
  'group-data-hovered/box:border-border-strong',
  'group-data-selected/box:border-primary group-data-selected/box:bg-primary',
  'group-data-indeterminate/box:border-primary group-data-indeterminate/box:bg-primary',
  'group-data-focus-visible/box:ring-2 group-data-focus-visible/box:ring-ring group-data-focus-visible/box:ring-offset-2 group-data-focus-visible/box:ring-offset-background',
].join(' ');
/** The tick's size in pixels. */
export const tableCheckboxIconSize = 12;

export const tableEmptyClass = 'px-4 py-12 text-center text-foreground-muted';

/** The size of the sort arrow, in pixels. */
export const tableSortIconSize = 14;

export type TableColumnVariants = VariantProps<typeof tableColumnVariants>;
