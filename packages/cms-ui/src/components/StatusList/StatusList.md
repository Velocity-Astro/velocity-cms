# StatusList

How a few things stand at a glance: one line each, a coloured dot, what it is about and where it stands in a few words. The top of a settings panel.

## Use it for

- Whether a connection is working, and the last thing it did.
- Which optional parts of a plugin are on.

## Don't use it for

- A sentence of advice. Say what is wrong in a few words here, and how to fix it where it is fixed.
- A list of things to open. Use a `Table` or a `SettingsList`.

## Example

```tsx
<StatusList
  label="Status"
  items={[
    { id: 'orders', label: 'Orders from Polar', value: 'Receiving, 70 so far', tone: 'success' },
    { id: 'google', label: 'Google Analytics', value: 'Needs a secret', tone: 'warning' },
  ]}
/>
```
