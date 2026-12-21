import type { HomeWidgetPlace, HomeWidgetSize } from '@velocity-astro/cms-core';

/** A widget Home can show, as the screen offers it: where it goes and how wide it is until someone says otherwise. */
export interface OfferedWidget {
  readonly id: string;
  /** Its width while no layout names it. One of `sizes`. */
  readonly size: HomeWidgetSize;
  /** The widths it may have, narrowest first. */
  readonly sizes: readonly HomeWidgetSize[];
  /** Whether it starts hidden while no layout names it. */
  readonly hidden?: boolean;
}

/**
 * Home's widgets in the order a layout gives them, each with its width and whether it is hidden.
 * Every widget offered is placed once, and nothing else: a layout names widgets of plugins that
 * may be off now, and those are left out. One the layout does not name (a plugin switched on since
 * it was saved) goes after the widget it follows in Home's own order, as wide as it starts. A
 * width a widget no longer takes becomes the one it starts with. With no layout, Home's own order.
 */
export function arrangeHome(offered: readonly OfferedWidget[], layout: readonly HomeWidgetPlace[] | null): HomeWidgetPlace[] {
  const byId = new Map(offered.map((widget) => [widget.id, widget]));
  const placed: HomeWidgetPlace[] = [];
  for (const place of layout ?? []) {
    const widget = byId.get(place.id);
    if (widget === undefined || placed.some((one) => one.id === place.id)) continue;
    placed.push({ id: place.id, size: widget.sizes.includes(place.size) ? place.size : widget.size, hidden: place.hidden });
  }
  offered.forEach((widget, index) => {
    if (placed.some((one) => one.id === widget.id)) return;
    const own: HomeWidgetPlace = { id: widget.id, size: widget.size, hidden: widget.hidden === true };
    // After the nearest widget before it in Home's own order that is placed already; first when there is none.
    const before = offered.slice(0, index).reverse().find((earlier) => placed.some((one) => one.id === earlier.id));
    const at = before === undefined ? 0 : placed.findIndex((one) => one.id === before.id) + 1;
    placed.splice(at, 0, own);
  });
  return placed;
}

/** The widgets with one moved to the place it has among those shown, the hidden ones keeping theirs. */
export function moveWidget(places: readonly HomeWidgetPlace[], id: string, index: number): HomeWidgetPlace[] {
  const shown = places.filter((place) => !place.hidden);
  const from = shown.findIndex((place) => place.id === id);
  const target = shown[index];
  const moving = places.find((place) => place.id === id);
  if (from === -1 || target === undefined || moving === undefined || target.id === id) return [...places];
  const rest = places.filter((place) => place.id !== id);
  const at = rest.findIndex((place) => place.id === target.id);
  rest.splice(from < index ? at + 1 : at, 0, moving);
  return rest;
}

/** Whether two layouts show the same widgets, in the same order and widths. */
export function sameLayout(a: readonly HomeWidgetPlace[], b: readonly HomeWidgetPlace[]): boolean {
  return a.length === b.length && a.every((place, index) => place.id === b[index]?.id && place.size === b[index]?.size && place.hidden === b[index]?.hidden);
}
