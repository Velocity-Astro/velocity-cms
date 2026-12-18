import { cva, type VariantProps } from 'class-variance-authority';
import { fieldDescriptionClass, fieldErrorClass, fieldLabelClass } from '../../components/field.js';

export const sectionListClass = 'flex min-w-0 flex-col gap-2';
export const sectionListLabelClass = fieldLabelClass;
export const sectionListDescriptionClass = fieldDescriptionClass;
export const sectionListErrorClass = fieldErrorClass;
export const sectionListItemsClass = 'flex flex-col gap-2';
export const sectionListEmptyClass = 'rounded-md border border-dashed border-border px-3 py-6 text-center text-sm text-foreground-muted';
export const sectionListAddClass = 'flex';
/** The list's name, with the way to any section by its name at the other end. */
export const sectionListTopClass = 'flex min-h-8 items-center justify-between gap-2';

export const sectionVariants = cva('group/section motion-rise min-w-0 rounded-lg border bg-card', {
  variants: {
    /** Open, it is set apart from the closed ones around it. */
    isOpen: { true: 'shadow-sm', false: '' },
    state: {
      default: 'border-border',
      problem: 'border-destructive',
      /** Being dragged: it stays in its place, faded, until it is dropped. */
      dragging: 'border-border opacity-50',
      /** A section is held over it with the keyboard, and would take its place. */
      target: 'border-ring ring-2 ring-ring',
    },
  },
  defaultVariants: { state: 'default', isOpen: false },
});

/** Open, the heading stays at the top of what scrolls while the section's fields go under it. */
export const sectionHeaderVariants = cva('flex items-center gap-1 py-1 pr-2 pl-1', {
  variants: {
    isOpen: { true: 'sticky top-0 layer-raised rounded-t-lg border-b border-border bg-card', false: '' },
  },
  defaultVariants: { isOpen: false },
});
/** The handle a section is dragged by. */
export const sectionGripClass = [
  'grid h-8 w-6 shrink-0 cursor-grab place-items-center rounded-md text-foreground-subtle outline-none',
  'transition-colors motion-fast data-hovered:bg-secondary data-hovered:text-foreground data-pressed:cursor-grabbing',
  'data-focus-visible:ring-2 data-focus-visible:ring-input-focus',
].join(' ');
/** Where a dragged section would land, between two others. */
export const sectionDropLineClass = 'my-1 h-0.5 rounded-full bg-ring';
export const sectionHeadingClass = 'min-w-0 flex-1';
export const sectionTriggerClass = [
  'flex w-full min-w-0 cursor-default items-center gap-3 rounded-md px-2 py-2 text-left outline-none',
  'transition-colors motion-fast data-hovered:bg-secondary',
  'data-focus-visible:ring-2 data-focus-visible:ring-input-focus',
].join(' ');
export const sectionChevronClass = 'shrink-0 text-foreground-muted';

/** The block's icon, left out on a phone, where the row needs its width for the words and the buttons. */
export const sectionIconVariants = cva('hidden size-8 shrink-0 place-items-center rounded-md sm:grid', {
  variants: {
    tone: {
      default: 'bg-secondary text-secondary-foreground',
      quiet: 'bg-background-secondary text-foreground-subtle',
    },
  },
  defaultVariants: { tone: 'default' },
});

export const sectionTextClass = 'flex min-w-0 flex-1 flex-col';
export const sectionTitleVariants = cva('truncate text-sm font-medium', {
  variants: {
    tone: {
      default: 'text-foreground',
      quiet: 'text-foreground-muted',
    },
  },
  defaultVariants: { tone: 'default' },
});
/** Under the title: the summary, which gives way to a tag after it (such as a block no longer used). */
export const sectionDetailClass = 'flex min-w-0 items-center gap-2';
export const sectionSummaryClass = 'min-w-0 truncate text-sm text-foreground-muted';
/** In an open section's heading: where it is among them, "Section 3 of 9". */
export const sectionHeaderPositionClass = 'shrink-0 text-xs font-medium text-foreground-subtle';
/**
 * A closed row shows its buttons where a pointer is over it or the keyboard is in it, so a long list
 * reads as its titles. With touch there is nothing to point with, so they always show; open, too.
 */
export const sectionActionsVariants = cva('flex shrink-0 items-center', {
  variants: {
    isOpen: {
      true: '',
      false: 'transition-opacity motion-fast pointer-fine:opacity-0 pointer-fine:group-hover/section:opacity-100 pointer-fine:group-focus-within/section:opacity-100',
    },
  },
  defaultVariants: { isOpen: false },
});
/** The heading above it already draws the line between them while it is open. */
export const sectionPanelClass = 'p-4';
/** At the foot of an open section: the way to the one before or after, where its last field leaves off. */
export const sectionStepsClass = 'flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3';
export const sectionStepButtonsClass = 'flex items-center gap-2';
/**
 * The gap between two sections, holding the + that adds one there. It takes no room: the button sits
 * over the gap, shown where a pointer is over it or the keyboard is on it. With touch, where nothing
 * points, "Add section" under the list is the way.
 */
export const sectionInsertClass = 'group/insert relative layer-raised flex h-0 justify-center pointer-coarse:hidden';
export const sectionInsertButtonClass = [
  'absolute -top-3 transition-opacity motion-fast',
  'opacity-0 group-hover/insert:opacity-100 focus-within:opacity-100',
].join(' ');
export const sectionProblemClass = 'px-4 pb-3 text-sm text-destructive';

/** The sizes of a section's icons, in pixels. */
export const sectionIconSize = 16;

export type SectionVariants = VariantProps<typeof sectionVariants>;
