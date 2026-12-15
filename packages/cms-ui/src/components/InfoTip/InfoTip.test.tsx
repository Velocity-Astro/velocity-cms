import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { NumberField } from '../NumberField/index.js';
import { Select } from '../Select/index.js';
import { TextField } from '../TextField/index.js';
import { FieldHelp, InfoTip } from './InfoTip.js';

it('opens its help on a press and closes it with Escape', async () => {
  const user = userEvent.setup();
  render(<InfoTip label="About the key" title="Where to find it" steps={['Open Settings.', 'Copy the key.']} />);
  await user.click(screen.getByRole('button', { name: 'About the key' }));
  const tip = screen.getByRole('dialog', { name: 'Where to find it' });
  expect(tip.textContent).toContain('Copy the key.');
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('opens from the keyboard', async () => {
  const user = userEvent.setup();
  render(<InfoTip label="About the key" content="It starts with sk_." />);
  await user.tab();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('dialog').textContent).toContain('It starts with sk_.');
});

it('puts a field’s help behind a tip beside its label inside FieldHelp', async () => {
  const user = userEvent.setup();
  const { container } = render(
    <FieldHelp tipLabel={(label) => `About ${label}`}>
      <TextField label="Measurement ID" description="It starts with G-." />
    </FieldHelp>,
  );
  expect(screen.queryByText('It starts with G-.')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Measurement ID' })).toBeTruthy();
  await expectAccessible(container);
  await user.click(screen.getByRole('button', { name: 'About Measurement ID' }));
  expect(screen.getByRole('dialog').textContent).toContain('It starts with G-.');
});

it('leaves a field’s help under it everywhere else', () => {
  render(<TextField label="Measurement ID" description="It starts with G-." />);
  expect(screen.getByText('It starts with G-.')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
});

it('keeps the tip apart from the field it sits in: a select still opens from its own button', async () => {
  const user = userEvent.setup();
  render(
    <FieldHelp tipLabel={(label) => `About ${label}`}>
      <Select label="Cookie banner" description="Leave empty to show none." options={[{ id: 'ask', label: 'Ask first' }]} />
      <NumberField label="Longest description" description="In characters." />
    </FieldHelp>,
  );
  await user.click(screen.getByRole('button', { name: 'About Cookie banner' }));
  expect(screen.getByRole('dialog').textContent).toContain('Leave empty to show none.');
  expect(screen.queryByRole('listbox')).toBeNull();
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('button', { name: 'About Longest description' }));
  expect(screen.getByRole('dialog').textContent).toContain('In characters.');
});
