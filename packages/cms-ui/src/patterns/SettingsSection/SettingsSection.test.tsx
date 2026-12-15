import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { TextField } from '../../components/TextField/index.js';
import { expectAccessible } from '../../testing/accessible.js';
import { SettingsSection, SettingsStack } from './SettingsSection.js';

it('names each group by its heading, with its caption under it', async () => {
  const { container } = render(
    <SettingsStack>
      <SettingsSection title="Ownership" caption="Proves the site is yours.">
        <TextField label="Search Console code" />
      </SettingsSection>
      <SettingsSection title="Keys">
        <TextField label="API key" />
      </SettingsSection>
    </SettingsStack>,
  );
  const ownership = screen.getByRole('region', { name: 'Ownership' });
  expect(ownership.textContent).toContain('Proves the site is yours.');
  expect(screen.getByRole('region', { name: 'Keys' })).toBeTruthy();
  expect(screen.getAllByRole('heading', { level: 3 })).toHaveLength(2);
  await expectAccessible(container);
});
