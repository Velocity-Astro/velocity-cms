# PagePreview

A page of the site as it would look with what is in a form now, in a frame. The site draws the
page itself, from what the form holds, so the frame shows exactly what visitors would get. Nothing
of the page is drawn by the editor.

## Use it for

- The page beside the form that builds it.

## Don't use it for

- A picture. Use `Thumbnail`.
- Opening the page to read it whole, or to send to someone. Use a link that opens a new tab.

## Behaviour

- `draft` is posted to `address` in a form field named `draft`, into the frame. The first page is
  asked for at once; after that, half a second after the last change.
- The form that posts it is put at the end of the page, so the preview can sit inside a form of the screen's own.
- Once the page in the frame says it is ready, a change of `draft` is sent to it instead (`draw`), after a shorter pause: the page asks for itself again in the background and changes only what is drawn differently, then says `drawn`. When it cannot (it says `whole`, or does not answer in time), or when the sections in `tools` were added, removed or put in another order, the page is drawn again whole, as the first time.
- `address` must be on this site. The frame listens only to this site's own page, and only in
  this frame.
- A page that says which of its sections was pressed has it passed to `onSectionPress`, with the
  field that was pressed where the page marks its fields. `shownSectionId` asks the page to
  outline a section and bring it into view, again each time the page is drawn.
- A part every page shows (a header, a footer, an announcement bar) that the page marks comes to
  `onPartPress` when it is pressed, with the key of the single page it comes from and the field
  pressed, where one was. It has no bar: open its fields beside the page.
- `typable` says where words may be typed on the page itself (for each section, its fields by key), and is told to the page each time it is drawn. What is typed there comes to `onWords` as it is typed. The page shows those words already, so the change of `draft` that follows them asks for no new page; a change made in the form still does.
- `width` tries the page at a phone's, a tablet's or the pane's own width.
- `tools` puts a small bar on the section the pointer is in (its name, move up, move down, copy, remove) and a button at each of its edges that adds a section there. The page changes nothing itself: what was pressed comes to `onSectionAction`, and whoever holds the sections makes the change. A section can also be dragged by its bar: a line shows where it would land, and letting go calls `onSectionMove` with the section it should come before. The bar is for a pointer; give the same actions in the form. A section of `tools` may also list its `pictures` (their fields, as keys): the page then shows a button on each while the pointer is over it, named by `labels.picture`, and a press calls `onSectionPicture` with the section and the field. Open the window the picture is chosen in. Its `links` are the same for links and buttons, named by `labels.link`: a press calls `onSectionLink`. Its `lists` (each list's field, how many items it has and whether it is full) put a small bar on the item the pointer is in: earlier, later, duplicate, remove, named by `labels.itemUp` and the rest. A press calls `onSectionItem` with the list, the item's place and what was asked. `onSectionPress` says as its third argument when a field is not typed into on the page, so the form is wanted. `onTextLink` is called when the page asks where a link in text written there should lead: ask the person, then call the answer it hands you with an address, nothing to remove the link, or `null` to leave it.
- A page drawn again stays where the person left it. `shownSectionId` brings a section into view on the first page, when it changes, and when it changed together with `draft` (a section just moved or added); a later change of `draft` alone leaves the page where it is and only outlines the section.
- `company` says who else is working in which section (a section's id, then their names as words). The page outlines each such section in the colour that informs and writes the words on it; it stops nobody from working there too.
- Sections may hold sections (the columns of a row). `tools.sections` then lists the inner ones too, each with the `list` it is in and the `group` of lists that take each other's sections, and `tools.slots` says which places are empty or full. An empty place gets a button that calls `onSectionSlot` with the section it is in and the place's field, and a section dragged into another place calls `onSectionMove` with that place as its third argument.
- A section of `tools` may list its `swatches`: looks chosen among a few of the site's colours (a background), each with its field, its name, the choices with a sample colour, and the one chosen. The section's bar then shows a dot for each choice, and a press calls `onSectionSwatch` with the section, the field and the choice.
- The page takes no change back itself. When the keys for undo or redo are pressed there, outside text being written with its formatting, `onUndo` or `onRedo` is called, and the page is drawn again from what the form then holds.
- `action` is the one thing to do with the page, such as opening it larger: a `Button` at the start of the bar, where `note` would be.
- `isBare` leaves out its border, for a place that frames it already, such as a whole window.
- With no `address` there is no page yet, and `emptyText` says so.
- It fills the height it is given, so put it in something with a height, such as `Workbench`.

## Example

```tsx
<PagePreview
  label="Why list with us, as it would look"
  address={preview.path}
  draft={JSON.stringify({ id: entry.id, data })}
  width={width}
  toolbar={<Segmented label="Width" … />}
  emptyText="Save the page once to see it here."
  onSectionPress={open}
/>
```
