# Dialog

A window over the page that must be dealt with before going back to it. Focus moves into it, stays
inside it, and returns to where it was when it closes. The page behind cannot be scrolled or
reached.

## Use it for

- A short task that belongs to the page behind it: rename, add a field, choose an image.
- A question that needs an answer before going on. For "are you sure?", use the `ConfirmDialog`
  pattern, which is built on this.

## Don't use it for

- A whole form or a long task: that is a page.
- A message that needs no answer: that is a toast.
- A dialog opened from a dialog.

## Side panel

`placement="side"` draws the dialog down the right edge at full height, for a task with a few
more fields that still belongs to the page behind it: an image's details, a field's settings.
From a tablet up it floats just inside the window's edge with rounded corners, like the editor's
own frame; on a phone it takes the whole width. It behaves the same way in every other respect.

A panel is laid out in three bands:

- **The header**, set apart by a line: an `icon` on a tile in the editor's accent (or a `person`,
  shown by photo or initials), a `kicker` over the title that says where it belongs, the `title`
  with a `status` tag beside it, and a `description` line under it (an email address, a size, what
  the panel is for). Put help that used to open the body here.
- **The body**, which scrolls: split it into a few `Group`s, each with a small heading. Show facts
  with `DetailList`; give a `Switch` its `description` rather than a line of text under it.
- **The footer**, a bar of its own that stays in view: the main buttons at the end, main action
  last, and a button that removes (Delete, Remove) set apart at the start with `footerStart`.

```tsx
<Dialog
  isOpen={isOpen}
  onOpenChange={setOpen}
  placement="side"
  kicker="Contact us"
  title="Tom Okafor"
  description="tom@example.com"
  person={{ name: 'Tom Okafor' }}
  status={{ label: 'New', tone: 'info' }}
  closeLabel="Close"
  footerStart={<Button variant="ghostDanger" icon={Trash2}>Delete</Button>}
  footer={<Button>Mark as handled</Button>}
>
  <Stack gap={8}>
    <Group title="Details"><DetailList items={details} /></Group>
    <Group title="What they sent"><DetailList layout="stacked" items={answers} /></Group>
  </Stack>
</Dialog>
```

## Closing

Escape, a press outside, and the close button (when `closeLabel` is given) all call
`onOpenChange(false)`. With `role="alertdialog"` a press outside does nothing, so the question is
answered on purpose.

## Example

```tsx
<Dialog
  isOpen={isOpen}
  onOpenChange={setOpen}
  title="Rename listing"
  closeLabel="Close"
  footer={
    <>
      <Button variant="secondary" onPress={() => setOpen(false)}>Cancel</Button>
      <Button onPress={rename}>Rename</Button>
    </>
  }
>
  <TextField label="Title" value={title} onChange={setTitle} />
</Dialog>
```

## Motion

A dialog in the middle grows into place; a panel at the side slides in from the edge. Both leave
the same way, faster. To see it leave, close it with `isOpen` and take it away in `onClosed`,
which is called once it has gone. A dialog that is unmounted while open simply disappears.
