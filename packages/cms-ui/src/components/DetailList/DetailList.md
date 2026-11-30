# DetailList

Facts about one thing, each under its label, in a frame split by hairlines: the details of an
image, when and where a submission came from, what a visitor wrote. It is a `<dl>`, so each label
is read out with its value.

## Use it for

- The facts at the top of a side panel, with `layout="columns"`: a label beside each value, and an
  icon before the label when it helps the eye.
- Answers and anything that runs to a few lines, with `layout="stacked"`: the label over its
  value. Plain text keeps its own line breaks and is never read as markup.

## Don't use it for

- Many things of the same kind with the same facts: that is a `Table`.
- Fields to fill in: those are form fields, grouped with `Group` or `Fieldset`.

## Example

```tsx
<DetailList
  items={[
    { id: 'received', label: 'Received', value: '2 hours ago', icon: Clock },
    { id: 'page', label: 'Sent from', value: '/sell/' },
  ]}
/>
```

A value may be words, a `Link` or a `Tag`; `help` adds a sentence under it.
