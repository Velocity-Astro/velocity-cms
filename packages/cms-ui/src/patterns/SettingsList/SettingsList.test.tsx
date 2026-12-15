import { render, screen } from '@testing-library/react';
import { KeyRound } from 'lucide-react';
import { expect, it } from 'vitest';
import { Button } from '../../components/Button/index.js';
import { Tag } from '../../components/Tag/index.js';
import { TextField } from '../../components/TextField/index.js';
import { expectAccessible } from '../../testing/accessible.js';
import { SettingsList, SettingsRow } from './SettingsList.js';

it('lists each row with its label, its state and what opens under it', async () => {
  const { container } = render(
    <SettingsList label="Keys">
      <SettingsRow icon={KeyRound} label="Signing secret" end={<Tag tone="success">Saved</Tag>} />
      <SettingsRow icon={KeyRound} label="API key" meta="Optional" end={<Button size="sm">Add</Button>}>
        <TextField label="API key" isLabelHidden type="password" />
      </SettingsRow>
    </SettingsList>,
  );
  const list = screen.getByRole('list', { name: 'Keys' });
  const rows = screen.getAllByRole('listitem');
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toBe('Signing secretSaved');
  expect(rows[1]?.textContent).toContain('Optional');
  expect(list.querySelectorAll('svg[aria-hidden]')).toHaveLength(2);
  expect(screen.getByLabelText('API key')).toBeTruthy();
  await expectAccessible(container);
});
