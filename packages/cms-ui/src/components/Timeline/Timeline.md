# Timeline

Moments one after another down a rail, newest first: a dot for each, joined by a line to the
next, with where things stand now marked in the editor's orange. It is an ordered list named by
its `label`.

## Use it for

- The saves of an entry in its History panel, each with who made it, when, and a way to bring it
  back.
- What happened with one thing over time.

## Don't use it for

- Many things that are not one story: that is a `Table` or a `SectionList`.
- A handful of facts about one thing: that is a `DetailList`.

## Example

```tsx
<Timeline
  label="History"
  items={revisions.map((revision) => ({
    id: String(revision.revision),
    marker: revision.isCurrent ? 'current' : 'default',
    heading: <Text size="sm" tone="muted">{revision.when}</Text>,
    children: <Text>{revision.about}</Text>,
  }))}
/>
```
