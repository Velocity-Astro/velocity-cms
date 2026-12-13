import type { Meta, StoryObj } from '@storybook/react-vite';
import { DemoBar } from './DemoBar.js';

const meta = {
  title: 'Patterns/Page/DemoBar',
  component: DemoBar,
  parameters: { layout: 'fullscreen' },
  args: {
    label: 'Restaurant template demo',
    navLabel: 'This demo',
    hideLabel: 'Hide this bar',
    onHide: () => undefined,
    links: [
      { id: 'site', label: 'Site', href: '/' },
      { id: 'admin', label: 'Admin', href: '/admin', isCurrent: true },
      { id: 'page', label: 'Template page', href: 'https://example.com/premium/restaurant/', isSecondary: true },
      { id: 'lifetime', label: 'Lifetime access', href: 'https://example.com/buy/lifetime/', isSecondary: true },
      { id: 'buy', label: 'Buy the template', href: 'https://example.com/buy/restaurant/', isPrimary: true },
    ],
  },
} satisfies Meta<typeof DemoBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const FewLinks: Story = { args: { links: [{ id: 'site', label: 'Back to the site', href: '/' }] } };
