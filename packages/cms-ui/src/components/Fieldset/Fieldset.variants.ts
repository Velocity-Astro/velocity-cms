import { cva } from 'class-variance-authority';
import { fieldDescriptionClass, fieldLabelClass } from '../field.js';

export const fieldsetVariants = cva('flex min-w-0 flex-col gap-4', {
  variants: {
    frame: {
      box: 'rounded-md border border-border p-4',
      /** Inside something framed: a line along the top that the name sits on. */
      line: 'border-t border-border pt-3',
      /** Inside something that already frames it, such as a row that opens. */
      none: '',
    },
  },
  defaultVariants: { frame: 'box' },
});
export const fieldsetLegendVariants = cva('', {
  variants: {
    hidden: {
      false: `${fieldLabelClass} px-1`,
      true: 'sr-only',
    },
  },
  defaultVariants: { hidden: false },
});
export const fieldsetDescriptionClass = fieldDescriptionClass;
/** The legend with the tip beside it. */
export const fieldsetLegendRowClass = 'inline-flex items-center gap-1';
/** The name of a set that closes, as the button that opens and closes it. */
export const fieldsetToggleClass = [
  'inline-flex max-w-full min-w-0 cursor-default items-center gap-1.5 rounded-md text-left outline-none',
  'transition-colors motion-fast data-hovered:text-foreground-secondary',
  'data-focus-visible:ring-2 data-focus-visible:ring-input-focus',
].join(' ');
export const fieldsetChevronClass = 'shrink-0 text-foreground-muted';
/** Beside the name of a closed set: what is set inside. */
export const fieldsetSummaryClass = 'min-w-0 truncate font-normal text-foreground-muted';
/** The fields of a set that closes, spaced as the set's own are. */
export const fieldsetBodyClass = 'flex min-w-0 flex-col gap-4';
export const fieldsetIconSize = 16;
