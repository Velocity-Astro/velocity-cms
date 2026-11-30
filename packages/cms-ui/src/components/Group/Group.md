# Group

A titled part of a panel: one of the few groups a side panel or a long card is split into, each
under a small heading in capitals, so a reader finds their way without reading every line. It is
a `<section>` named by its heading.

## Use it for

- The parts of a side panel: "Details" and "What they sent" on a submission; "The form", "Who is
  told" and "After sending" in a form's settings.
- Fields and facts alike: a `DetailList`, form fields, a list of rows.

## Don't use it for

- A framed part of a screen with a larger heading: that is a `Card`.
- Fields that are one answer between them, such as the parts of an address: that is a `Fieldset`.

## Example

```tsx
<Stack gap={8}>
  <Group title="Details">
    <DetailList items={details} />
  </Group>
  <Group title="Who is told" description="Each address is emailed when the form is sent.">
    <TextArea label="Email addresses" value={notify} onChange={setNotify} />
  </Group>
</Stack>
```
