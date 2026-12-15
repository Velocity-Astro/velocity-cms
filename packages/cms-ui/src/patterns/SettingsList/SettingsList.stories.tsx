import type { Meta, StoryObj } from '@storybook/react-vite';
import { Ellipsis, KeyRound, Lock, Plus } from 'lucide-react';
import { Button } from '../../components/Button/index.js';
import { IconButton } from '../../components/IconButton/index.js';
import { InfoTip } from '../../components/InfoTip/index.js';
import { Tag } from '../../components/Tag/index.js';
import { TextField } from '../../components/TextField/index.js';
import { SettingsList, SettingsRow } from './SettingsList.js';

const meta = {
  title: 'Patterns/Settings/SettingsList',
  component: SettingsList,
  args: { children: null },
} satisfies Meta<typeof SettingsList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Keys: Story = {
  render: () => (
    <SettingsList>
      <SettingsRow
        icon={KeyRound}
        label="Webhook signing secret"
        tip={<InfoTip label="About Webhook signing secret" content="Polar shows it once, when the webhook is made." />}
        end={
          <>
            <Tag tone="success" icon={Lock}>
              Saved
            </Tag>
            <IconButton label="More for Webhook signing secret" icon={Ellipsis} size="sm" />
          </>
        }
      />
      <SettingsRow
        icon={KeyRound}
        label="Measurement Protocol secret"
        end={
          <Button variant="secondary" size="sm" icon={Plus}>
            Add
          </Button>
        }
      />
      <SettingsRow icon={KeyRound} label="AI service key">
        <TextField label="AI service key" isLabelHidden type="password" />
      </SettingsRow>
    </SettingsList>
  ),
};
