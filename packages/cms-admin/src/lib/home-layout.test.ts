import { describe, expect, it } from 'vitest';
import { arrangeHome, moveWidget, sameLayout, type OfferedWidget } from './home-layout.js';

const offered: OfferedWidget[] = [
  { id: 'content', size: 'full', sizes: ['twoThirds', 'full'] },
  { id: 'analytics/visitors', size: 'full', sizes: ['half', 'full'] },
  { id: 'recent', size: 'twoThirds', sizes: ['twoThirds', 'full'] },
  { id: 'inbox', size: 'third', sizes: ['third', 'half'] },
  { id: 'follow-ups', size: 'third', sizes: ['third', 'half'], hidden: true },
];

describe('arrangeHome', () => {
  it("is Home's own order with no layout", () => {
    expect(arrangeHome(offered, null).map(({ id, size, hidden }) => `${id} ${size}${hidden ? ' hidden' : ''}`)).toEqual([
      'content full',
      'analytics/visitors full',
      'recent twoThirds',
      'inbox third',
      'follow-ups third hidden',
    ]);
  });

  it('follows a layout, leaves out what is gone, and puts what is new after the widget it follows', () => {
    const layout = [
      { id: 'inbox', size: 'half' as const, hidden: false },
      { id: 'sales/sales', size: 'full' as const, hidden: false },
      { id: 'content', size: 'third' as const, hidden: true },
      { id: 'recent', size: 'full' as const, hidden: false },
      { id: 'recent', size: 'twoThirds' as const, hidden: true },
    ];
    // Analytics and Follow-ups came since: each goes after its neighbour in Home's own order (Content, Inbox). A width Content does not take becomes its own.
    expect(arrangeHome(offered, layout)).toEqual([
      { id: 'inbox', size: 'half', hidden: false },
      { id: 'follow-ups', size: 'third', hidden: true },
      { id: 'content', size: 'full', hidden: true },
      { id: 'analytics/visitors', size: 'full', hidden: false },
      { id: 'recent', size: 'full', hidden: false },
    ]);
    expect(arrangeHome(offered, [{ id: 'recent', size: 'full', hidden: false }])[0]).toEqual({ id: 'content', size: 'full', hidden: false });
  });
});

describe('moveWidget', () => {
  const places = arrangeHome(offered, null);
  it('moves a widget among those shown, either way, and keeps the hidden where they were', () => {
    expect(moveWidget(places, 'content', 2).map((place) => place.id)).toEqual(['analytics/visitors', 'recent', 'content', 'inbox', 'follow-ups']);
    expect(moveWidget(places, 'inbox', 0).map((place) => place.id)).toEqual(['inbox', 'content', 'analytics/visitors', 'recent', 'follow-ups']);
    expect(moveWidget(places, 'inbox', 3)).toEqual(places);
    expect(moveWidget(places, 'inbox', 9)).toEqual(places);
  });

  it('tells layouts apart', () => {
    expect(sameLayout(places, arrangeHome(offered, null))).toBe(true);
    expect(sameLayout(places, moveWidget(places, 'inbox', 0))).toBe(false);
  });
});
