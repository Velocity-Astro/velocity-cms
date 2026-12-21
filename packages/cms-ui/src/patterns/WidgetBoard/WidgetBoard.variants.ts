import { cva, type VariantProps } from 'class-variance-authority';

/**
 * The board, and while it is being arranged the panel that goes with it: beside it on a wide
 * screen, above it on a narrow one, so what finishes the arranging is never at the bottom of a long page.
 */
export const widgetBoardClass = 'flex w-full min-w-0 flex-col gap-6 xl:flex-row-reverse xl:items-start';

/** The panel stays in view while the board scrolls, as far from the top as the screen's own padding. */
export const widgetBoardPanelClass = 'flex w-full shrink-0 flex-col gap-4 xl:sticky xl:top-8 xl:w-80';

/**
 * Twelve columns from a tablet up, one on a phone. A widget that leaves a gap is followed by the
 * next that fits in it (`grid-flow-dense`), so a row of thirds never waits on a wide widget.
 */
export const widgetBoardGridClass = 'grid min-w-0 flex-1 grid-cols-1 gap-4 md:grid-flow-dense md:grid-cols-12';

/**
 * One widget, as wide as its size: a third and two thirds only from a wide screen up, where a
 * third still holds a chart; on a tablet a third is half a row and two thirds the whole of it.
 */
export const widgetVariants = cva('min-w-0', {
  variants: {
    size: {
      third: 'md:col-span-6 xl:col-span-4',
      half: 'md:col-span-6',
      twoThirds: 'md:col-span-12 xl:col-span-8',
      full: 'md:col-span-12',
    },
    state: {
      /** Shown as it is. A widget with nothing to show takes no place. */
      shown: 'empty:hidden',
      /** Being arranged: a frame with its tools on top, which takes what is dragged over it. */
      editing: 'motion-rise flex flex-col gap-1 rounded-xl border border-dashed border-border-strong bg-background-secondary p-1 transition-colors motion-fast',
      /** A dragged widget is held over it, and would land here. */
      target: 'flex flex-col gap-1 rounded-xl border border-ring bg-background-secondary p-1 ring-2 ring-ring',
      /** Being dragged: it stays in its place, faded, until it is dropped. */
      dragging: 'flex flex-col gap-1 rounded-xl border border-dashed border-border-strong bg-background-secondary p-1 opacity-50',
    },
  },
  defaultVariants: { size: 'full', state: 'shown' },
});

/** The widget's tools while it is arranged: the grip, its name, its widths, and moving and hiding it. */
export const widgetToolbarClass = 'flex min-w-0 flex-wrap items-center gap-1';
/** The grip and the name keep room for a short name; on a narrow widget the tools go to a line of their own. */
export const widgetTitleClass = 'flex min-w-0 grow basis-40 items-center gap-1';
export const widgetToolsClass = 'ml-auto flex shrink-0 items-center gap-1';
export const widgetGripClass = 'flex size-8 shrink-0 cursor-grab items-center justify-center text-foreground-muted';
export const widgetNameClass = 'min-w-0 flex-1 truncate text-sm font-medium text-foreground';
/** The widths are no choice on a phone, where every widget takes the whole row. */
export const widgetSizesClass = 'hidden shrink-0 md:flex';

/** What the widget shows. While it is arranged it is only a picture of itself: nothing in it can be pressed. */
export const widgetBodyVariants = cva('peer min-w-0', {
  variants: { isEditing: { true: 'pointer-events-none select-none', false: '' } },
  defaultVariants: { isEditing: false },
});

/** Said in place of a widget that has nothing to show now, so it can still be found and arranged. */
export const widgetEmptyClass = 'hidden rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-foreground-muted peer-empty:block';

/** The size of the tools' icons, in pixels. */
export const widgetIconSize = 16;

export type WidgetVariants = VariantProps<typeof widgetVariants>;
