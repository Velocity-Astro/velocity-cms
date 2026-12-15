# CopyField

A value a person takes somewhere else, such as an address to give another service or a line of code for their pages: read-only, cut short with an ellipsis where it is long, with a button that copies it whole.

## Use it for

- A webhook address to paste into another service.
- A snippet to add to a page, with `look="code"`.

## Don't use it for

- Anything the person types. Use `TextField`.
- A secret. A key is never shown again once saved.

## Example

```tsx
<CopyField label="Webhook address" value={address} copyLabel="Copy" copiedLabel="Copied" look="code" />
```
