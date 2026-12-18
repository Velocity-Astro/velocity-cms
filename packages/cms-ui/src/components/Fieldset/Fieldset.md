# Fieldset

Several fields that belong together, under one name. A screen reader says the name before each
field inside, so "City" is heard as "Address, City".

## Use it for

- A value made of parts: an address, a price with its currency, opening hours.
- Fields inside fields. A set can sit inside another set.

## Hidden legend

Inside a row that opens, the row's heading already says the name. `isLegendHidden` keeps the
legend for a screen reader and draws the set without its frame, so there is no box in a box.

## Flat

Inside something that already has a frame, such as an open section of a page, `isFlat` draws the
set as a line with its name on it, not a box. The name stays in view, unlike `isLegendHidden`.

## Closing

`isCollapsible` lets a set close to its name, for fields seldom changed, such as how a section
looks or its buttons. The name becomes a button that opens and closes it, and `summary` says in a
few words what is set inside while it is closed. It starts closed unless `defaultOpen` is set; its
owner can keep whether it is open with `isOpen` and `onOpenChange`. Closed, its fields are kept,
not shown. The set's name for a screen reader is its name alone.

## Don't use it for

- Splitting a long form into sections. Use a `Heading` over a `Stack`.
- One field. Its own label is enough.

## Example

```tsx
<Fieldset legend="Address">
  <TextField label="Street" />
  <TextField label="City" />
</Fieldset>
```
