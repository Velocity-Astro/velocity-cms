import type { Meta, StoryObj } from '@storybook/react-vite';
import { Switch } from '../../components/Switch/index.js';
import { TextField } from '../../components/TextField/index.js';
import { SettingsSection, SettingsStack } from './SettingsSection.js';

const meta = {
  title: 'Patterns/Settings/SettingsSection',
  component: SettingsSection,
  args: { title: 'Search results', children: null },
} satisfies Meta<typeof SettingsSection>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Groups: Story = {
  render: () => (
    <SettingsStack>
      <SettingsSection title="Search results">
        <TextField label="Title ending" placeholder=" | Lakeshore Realty" />
        <Switch label="Require a description before publishing" />
      </SettingsSection>
      <SettingsSection title="Ownership" caption="Proves the site is yours to Google and Bing.">
        <TextField label="Search Console code" />
      </SettingsSection>
    </SettingsStack>
  ),
};
