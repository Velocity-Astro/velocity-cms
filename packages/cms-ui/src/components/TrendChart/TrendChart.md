# TrendChart

A run of values over time, as a line: visitors a day, search clicks a day. It can lay the period before under it as a quiet
dashed line on the same scale, with a key, so a person sees at once whether this month is ahead of the last.

The line fills the width it is given and is always 10 rows of the spacing scale high. It shows the shape of a period, not its
figures: the start, the middle and the end are labelled under it, and nothing on the side.

## Use it for

- A run of days or weeks, where the shape matters more than any one figure.
- Comparing a period with the one before.

## Don't use it for

- A handful of values side by side, or named things: use `BarChart`.
- Exact figures someone will read off: put them in a `Stat` or a `Table` beside it.
- A brand-coloured line on a screen that already spends its orange elsewhere: use `tone="neutral"`.

## Accessibility

The line is hidden from screen readers. The chart is a figure named by `label`, and holds a list of each point's value in
words, which screen readers read in place of the picture.

## Example

```tsx
<TrendChart
  label="Visitors a day, last 28 days"
  points={days.map((day) => ({ id: day.date, label: day.short, value: day.visitors, valueText: `${day.long}: ${day.visitors} visitors` }))}
  before={previous.map((day) => day.visitors)}
  legend={{ now: 'Last 28 days', before: 'The 28 days before' }}
/>
```
