# SectionList

Sections of different kinds in an order a person chooses. Each opens to show its own fields.

## Use it for

- The sections of a page: a hero, then a feature grid, then questions.
- Any list whose items are of different kinds and too large to edit all at once.

## Don't use it for

- Several of the same small thing, such as photos or opening hours. Use `Repeater`.
- Showing rows nobody edits. Use `Table`.
- Switching between views of one thing. Use `Tabs`.

## Behaviour

- A section's heading is a button that opens and closes it. Closed, it shows the section's kind, a few of its words and, when something is wrong inside, what.
- Each section has move up, move down (or those in its menu, with `menuMoveLabels`) and a menu of the actions it is given. The first cannot move up and the last cannot move down.
- A section with a `tag`, such as "Hidden", is shown quieter, so it reads as not on the page.
- A section with `presence` ("Ana Ruiz is here") says so beside its title, while someone else is working in it.
- A section is dragged by its heading or the handle at its start, and a line shows where it would land. With the keyboard, Enter on the handle picks it up, Tab goes to another section, and Enter puts it down in that section's place; Escape puts it back. The up and down buttons do the same one step at a time.
- With no sections it shows `emptyText`, never an empty frame.
- `revealId` brings a section into view when it was chosen somewhere else, such as on the page beside the form.
- An open section's heading stays at the top of what scrolls while its fields go under it, so the section being worked on is always named.
- On a screen with a pointer, a closed row shows its move buttons and menu only while the pointer is over it or the keyboard is in it, so a long list reads as its titles. With touch they always show.
- With `stepLabels`, an open section's heading says where it is ("Section 3 of 9") and has buttons to the section before and after it and back to all of them; the same two step buttons end the section. Stepping calls `onOpenChange` with that section's id, brings it to the top and puts the keyboard on its heading. Whether the one left closes is the list owner's choice: close it to show one section at a time.
- With `stepLabels`, J goes to the next section and K to the one before while the keyboard is in the list, unless it is in something typed in or chosen from. A "Jump to" menu above the list opens any section by its name.
- With `insertLabel`, a + shows between two sections where the pointer is over the gap or the keyboard is on it, and calls `onAdd` with that place. "Add section" under the list calls it with nothing, for the end. With touch, the + is left out.
- With `menuMoveLabels`, moving up and down is in each section's menu instead of two buttons on every row; the handle still drags it.
- A section with a `flag`, such as "No heading", shows it beside the title in a warning tone, without being shown quieter.

## Example

```tsx
<SectionList
  label="Sections"
  items={sections.map((section) => ({ id: section.id, title: 'Call to action', summary: section.title, icon: Megaphone, content: <Fields />, actions }))}
  openIds={open}
  onOpenChange={toggle}
  emptyText="No sections yet"
  addLabel="Add section"
  onAdd={pick}
  onMove={move}
  onAction={act}
  moveUpLabel={(position) => `Move section ${position} up`}
  moveDownLabel={(position) => `Move section ${position} down`}
  moreLabel={(position) => `More for section ${position}`}
/>
```
