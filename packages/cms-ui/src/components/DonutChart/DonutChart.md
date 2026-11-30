# DonutChart

Parts of one whole as a ring, with a key that writes each part's value and share beside it: where visits came from, which
devices visitors used. The largest part is the brand colour and each one after it a lighter step of it, so the ring reads as
one thing; what is left over (`isRest`, "Other") is grey. The key and a list screen readers read carry the figures; the ring is
a picture.

## When to use

- A few parts of one whole, largest first, where the share matters as much as the count.

## When not to use

- More than six parts, or parts that are not of one whole: use `BarChart` with `layout="rows"`.
- Exact figures to compare across periods: use `Stat` or `Table`.

## Example

```tsx
<DonutChart
  label="Visits by kind of source"
  centre={{ value: '886', label: 'visits' }}
  slices={[
    { id: 'direct', label: 'Direct', value: 555, valueText: '555' },
    { id: 'referral', label: 'Referral', value: 127, valueText: '127' },
    { id: 'other', label: 'Other', value: 3, valueText: '3', isRest: true },
  ]}
/>
```
