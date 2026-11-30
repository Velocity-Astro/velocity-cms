# ScatterChart

Things placed by two figures, as dots: pages by their average place in search against how often they are clicked. Dots that
are worth a look are marked in the screen's orange, the rest are quiet, and a guide (what is usual) can be drawn as a dashed
line under them. A dot can be larger for what counts more, such as a page shown more often.

The plot fills the width it is given and is 14 rows of the spacing scale high. Each axis is labelled with the ticks it is given,
spread evenly from its least to its most, and named under the plot.

## Use it for

- Seeing which of many things stand apart from the rest on two measures at once.

## Don't use it for

- Values over time: use `TrendChart`.
- A handful of named values: use `BarChart`.
- Figures someone will read off: put them in a `Table` beside it.

## Accessibility

The dots are hidden from screen readers. The chart is a figure named by `label`, and holds a list of each point in words, which
screen readers read in place of the picture. Pointed at, a dot shows the same words.

## Example

```tsx
<ScatterChart
  label="Pages by place and click-through"
  points={pages.map((page) => ({ id: page.path, x: page.position, y: page.ctr, isMarked: page.isLow, weight: page.share, valueText: `${page.name}: place ${page.position}, ${page.percent} clicked` }))}
  x={{ min: 0, max: 30, label: 'Average place', ticks: ['0', '10', '20', '30'] }}
  y={{ min: 0, max: 0.3, label: 'Clicked', ticks: ['0%', '10%', '20%', '30%'] }}
  guide={usual}
  legend={{ marked: 'Clicked less than usual', other: 'Other pages', guide: 'Usual for the place' }}
/>
```
