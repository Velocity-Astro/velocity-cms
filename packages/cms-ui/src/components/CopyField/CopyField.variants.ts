import { cva, type VariantProps } from 'class-variance-authority';
import { fieldBoxClass } from '../field.js';

export const copyFieldClass = 'flex min-w-0 flex-col gap-1.5';
export const copyFieldRowClass = 'flex min-w-0 items-center gap-2';
/** The value, read-only: cut short with an ellipsis rather than pushing the panel wider. */
export const copyFieldInputVariants = cva(`${fieldBoxClass} h-10 min-w-0 flex-1 truncate bg-background-secondary text-foreground-secondary`, {
  variants: {
    look: {
      text: '',
      code: 'font-mono text-sm',
    },
  },
  defaultVariants: { look: 'text' },
});

export type CopyFieldVariants = VariantProps<typeof copyFieldInputVariants>;
