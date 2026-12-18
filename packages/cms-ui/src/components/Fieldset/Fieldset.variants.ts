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
