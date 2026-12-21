# WidgetBoard

Widgets in rows of twelve columns, each a third, half, two thirds or the whole of a row: a dashboard that each person can arrange.

## Use it for

- The editor's Home: cards of figures, charts and lists that people show, hide and put in their own order.
- Any screen of cards someone arranges for themselves.

## Don't use it for

- Cards that are always shown in one order. Use `Grid`.
- Moving things between named states. Use `Board`.
- Putting the items of a list in order. Use `SectionList` or `Repeater`.

## Behaviour

- A widget is as wide as its `size`. A third is half a row on a tablet, two thirds the whole row; on a phone every widget takes the row.
- A widget that leaves a gap in a row is followed by the next one that fits there.
- A widget whose `content` draws nothing takes no place.
- While `isEditing`, each widget is a frame with its tools on top: its name, a choice of the widths in `sizes` (from a tablet up, and only when it has more than one), buttons that move it one place earlier or later, and one that hides it. What it shows can't be pressed then, and one that shows nothing says `labels.empty`.
- While `isEditing`, a widget is dragged onto another to take that one's place; the one under it is outlined. The buttons do the same for a keyboard, a screen reader or a touch screen.
- While `isEditing`, `panel` is shown beside the board on a wide screen and above it on a narrow one, so the way to finish is always in view.
- The board changes nothing itself: `onMove`, `onResize` and `onHide` are told, and the screen gives it the items again.
- It has no words of its own: every label comes in `labels`.

## Example

```tsx
<WidgetBoard
  label="Home"
  items={widgets.map((widget) => ({ id: widget.id, label: widget.name, size: widget.size, sizes: widget.sizes, content: <widget.Card /> }))}
  labels={{ width: 'Width', sizes: { third: '⅓', half: '½', twoThirds: '⅔', full: 'Full' }, earlier: (name) => `Move ${name} earlier`, later: (name) => `Move ${name} later`, hide: (name) => `Hide ${name}`, empty: 'Nothing to show right now' }}
  isEditing={isCustomizing}
  panel={<WidgetsPanel />}
  panelLabel="Widgets"
  onMove={move}
  onResize={resize}
  onHide={hide}
/>
```
