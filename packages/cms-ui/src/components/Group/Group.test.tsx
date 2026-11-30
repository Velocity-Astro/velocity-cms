import { render, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { Button } from '../Button/index.js';
import { Group } from './Group.js';

it('is a region named by its heading, holding what it groups', () => {
  render(
    <Group title="Who is told" description="Each address is emailed when the form is sent.">
      <p>office@example.com</p>
    </Group>,
  );
  const group = screen.getByRole('region', { name: 'Who is told' });
  expect(within(group).getByRole('heading', { level: 3, name: 'Who is told' })).toBeTruthy();
  expect(within(group).getByText('Each address is emailed when the form is sent.')).toBeTruthy();
  expect(within(group).getByText('office@example.com')).toBeTruthy();
});

it('shows its actions at the end of the heading', () => {
  render(
    <Group title="Notes" actions={<Button size="sm">Add a note</Button>}>
      <p>None yet</p>
    </Group>,
  );
  expect(within(screen.getByRole('region', { name: 'Notes' })).getByRole('button', { name: 'Add a note' })).toBeTruthy();
});

it('has no accessibility violations', async () => {
  const { container } = render(
    <Group title="Details" description="When and where.">
      <p>Two hours ago</p>
    </Group>,
  );
  await expectAccessible(container);
});
