# InfoTip

Help that waits beside a label until someone asks for it: a small (i) button that opens a panel with a few sentences, or numbered steps and a link.

`FieldHelp` puts every field inside it in the same mode: a field's `description` becomes an InfoTip beside its label, instead of a sentence under it.

## Use it for

- How to find a key or an address in another service, as steps.
- A setting whose label says what it is, and whose details only some people need.
- A panel of settings: wrap it in `FieldHelp`, so fields stand close together.

## Don't use it for

- Anything a person must read to fill the field in correctly, such as a format. Say it in the placeholder or the label.
- An error. A field shows its own.
- A hint on a button. Use `Tooltip`.

## Example

```tsx
<InfoTip label="About the signing secret" title="Where to find it" steps={['In Polar, open Settings, Webhooks.', 'Copy the secret.']} />

<FieldHelp tipLabel={(label) => `About ${label}`}>
  <TextField label="Measurement ID" description="In Google Analytics: Admin, Data streams." />
</FieldHelp>
```
