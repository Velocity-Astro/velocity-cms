# DemoBar

A strip across the top of a public demo's editor, on the rail's dark ground: what the visitor is trying, the way back to the
site, and how to buy what they are trying, with a button that hides it. One row on every window: on a phone the words at its
start and the links marked `isSecondary` are left out.

## Use it for

- The editor of a public demo of a template, above the whole frame (`AppShell` `banner`), and only for the demo's shared person.

## Don't use it for

- Anything a signed-in team sees: a site's own people never need it.
- A message about what happened: use a toast.

## Accessibility

The links are a `nav` named by `navLabel`, and the one for where the visitor is now says so (`aria-current`). The hide
button's label is its name and its tooltip.

## Example

```tsx
<DemoBar
  label="Restaurant template demo"
  navLabel="This demo"
  hideLabel="Hide this bar"
  onHide={hide}
  links={[
    { id: 'site', label: 'Site', href: '/' },
    { id: 'admin', label: 'Admin', href: '/admin', isCurrent: true },
    { id: 'buy', label: 'Buy the template', href: 'https://deployvelocity.com/buy/restaurant/', isPrimary: true },
  ]}
/>
```
