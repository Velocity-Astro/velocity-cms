# Stat

One figure with what it counts: 3 drafts, 12 published.

## Use it for

- The handful of numbers at the top of a dashboard.
- A count a person checks at a glance before deciding where to go.

## Don't use it for

- A number inside a sentence. Use `Text`.
- A state. Use `Tag`.
- Anything a person can click. A Stat is never interactive: put a `Link` or a `Button` beside it.
- More than four in a row. Past that it is a `Table`.

## How it moved

`change` says how the figure moved since the period before, under it: an arrow for the way it went, and words that say it
("Up 12% on the 28 days before"). The words carry the meaning; the arrow is a picture. `tone` says whether that is good
news, which is not always the way up: a page that moved up in search has a lower position. Leave it out for a change that is
neither.

Give `badge` too ("+12%", "3×") for a figure people should not miss: it is drawn as a pill in the tone's colour with the
arrow, and `text` then says the rest ("on the 28 days before"), which is read after it.

## Example

```tsx
<Grid columns={3}>
  <Stat label="Published" value="12" />
  <Stat label="Drafts" value="3" detail="Not on the site yet" />
  <Stat label="Visitors" value="4,218" change={{ direction: 'up', tone: 'good', text: 'Up 12% on the 28 days before' }} />
  <Stat label="Visitors" value="519" change={{ direction: 'up', tone: 'good', badge: '+38%', text: 'on the 28 days before' }} />
</Grid>
```
