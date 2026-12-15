import { floatingPanelClass } from '../field.js';

/** The small round button beside a label. It stays quiet until it is hovered or focused. */
export const infoTipButtonClass = [
  'inline-flex size-6 shrink-0 cursor-default items-center justify-center rounded-md text-foreground-subtle',
  'motion-press outline-none data-hovered:bg-secondary data-hovered:text-foreground data-pressed:bg-secondary-hover',
  'data-focus-visible:ring-2 data-focus-visible:ring-ring',
].join(' ');
export const infoTipIconSize = 15;
export const infoTipPopoverClass = `${floatingPanelClass} max-w-xs p-0`;
export const infoTipDialogClass = 'flex flex-col gap-2 px-4 py-3 text-sm text-foreground-secondary outline-none';
export const infoTipTitleClass = 'text-sm font-semibold text-foreground';
export const infoTipTextClass = 'text-sm text-foreground-secondary';
export const infoTipStepsClass = 'flex list-decimal flex-col gap-1 pl-5 text-sm text-foreground-secondary';
export const infoTipOffset = 6;
/** A label and the tip beside it, on one line. */
export const infoTipRowClass = 'flex min-w-0 items-center gap-1';
