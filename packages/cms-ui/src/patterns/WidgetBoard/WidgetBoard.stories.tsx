import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { Card } from '../../components/Card/index.js';
import { Stat } from '../../components/Stat/index.js';
import { Switch } from '../../components/Switch/index.js';
import { Text } from '../../components/Text/index.js';
import { WidgetBoard, type WidgetBoardItem, type WidgetBoardLabels, type WidgetSize } from './WidgetBoard.js';

const labels: WidgetBoardLabels = {
  width: 'Width',
  sizes: { third: '⅓', half: '½', twoThirds: '⅔', full: 'Full' },
  earlier: (name) => `Move ${name} earlier`,
  later: (name) => `Move ${name} later`,
  hide: (name) => `Hide ${name}`,
  empty: 'Nothing to show right now',
};

interface Placed {
  readonly id: string;
  readonly label: string;
  readonly size: WidgetSize;
  readonly sizes: readonly WidgetSize[];
  readonly hidden: boolean;
}

const placed: Placed[] = [
  { id: 'published', label: 'Published', size: 'third', sizes: ['third', 'half'], hidden: false },
  { id: 'drafts', label: 'Drafts', size: 'third', sizes: ['third', 'half'], hidden: false },
  { id: 'changed', label: 'Unpublished changes', size: 'third', sizes: ['third', 'half'], hidden: false },
  { id: 'recent', label: 'Recent changes', size: 'twoThirds', sizes: ['twoThirds', 'full'], hidden: false },
  { id: 'inbox', label: 'Inbox', size: 'third', sizes: ['third', 'half'], hidden: false },
  { id: 'sales', label: 'Sales', size: 'full', sizes: ['half', 'full'], hidden: true },
];

const content = (one: Placed) =>
  one.id === 'inbox' ? null : one.id === 'recent' ? (
    <Card title="Recent changes" description="What was saved last.">
      <Text tone="secondary">How to Add a CMS to an Astro Site, 2 hours ago</Text>
    </Card>
  ) : (
    <Stat label={one.label} value={one.id === 'published' ? '69' : one.id === 'drafts' ? '0' : '1'} />
  );

const items = (all: readonly Placed[]): WidgetBoardItem[] => all.filter((one) => !one.hidden).map((one) => ({ id: one.id, label: one.label, size: one.size, sizes: one.sizes, content: content(one) }));

const meta = {
  title: 'Patterns/Data/WidgetBoard',
  component: WidgetBoard,
  args: { label: 'Home', items: items(placed), labels },
} satisfies Meta<typeof WidgetBoard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Arranging: Story = {
  render: function Arrange(args) {
    const [all, setAll] = useState(placed);
    const shown = all.filter((one) => !one.hidden);
    const change = (id: string, changes: Partial<Placed>) => setAll(all.map((one) => (one.id === id ? { ...one, ...changes } : one)));
    return (
      <WidgetBoard
        {...args}
        items={items(all)}
        isEditing
        panelLabel="Widgets"
        panel={
          <Card title="Widgets">
            {all.map((one) => (
              <Switch key={one.id} label={one.label} isSelected={!one.hidden} onChange={(isShown) => change(one.id, { hidden: !isShown })} />
            ))}
          </Card>
        }
        onResize={(id, size) => change(id, { size })}
        onHide={(id) => change(id, { hidden: true })}
        onMove={(id, index) => {
          const target = shown[index];
          const moving = all.find((one) => one.id === id);
          if (target === undefined || moving === undefined) return;
          const rest = all.filter((one) => one.id !== id);
          const at = rest.findIndex((one) => one.id === target.id);
          const from = shown.findIndex((one) => one.id === id);
          rest.splice(from < index ? at + 1 : at, 0, moving);
          setAll(rest);
        }}
      />
    );
  },
};
