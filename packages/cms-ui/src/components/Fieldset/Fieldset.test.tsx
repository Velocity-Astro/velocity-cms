import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { TextField } from '../TextField/index.js';
import { Fieldset } from './Fieldset.js';

it('groups its fields under its legend', () => {
  render(
    <Fieldset legend="Address">
      <TextField label="City" />
    </Fieldset>,
  );
  const group = screen.getByRole('group', { name: 'Address' });
  expect(within(group).getByRole('textbox', { name: 'City' })).toBeTruthy();
});

it('shows help for the whole set', () => {
  render(<Fieldset legend="Address" description="Used for the map." />);
  expect(within(screen.getByRole('group')).getByText('Used for the map.')).toBeTruthy();
});

it('keeps its name for a screen reader when the legend is hidden', () => {
  render(
    <Fieldset legend="Address" isLegendHidden>
      <TextField label="City" />
    </Fieldset>,
  );
  expect(within(screen.getByRole('group', { name: 'Address' })).getByRole('textbox', { name: 'City' })).toBeTruthy();
});

it('shows its name on a line instead of in a box when it is flat', () => {
  render(
    <Fieldset legend="Buttons" isFlat>
      <TextField label="Words" />
    </Fieldset>,
  );
  const group = screen.getByRole('group', { name: 'Buttons' });
  expect(screen.getByText('Buttons')).toBeTruthy();
  expect(group.className).not.toContain('rounded-md');
});

it('closes to its name and a line on what is set, for fields seldom changed, and opens from its name', async () => {
  const user = userEvent.setup();
  render(
    <Fieldset legend="Look" isFlat isCollapsible summary="Bold, blue">
      <TextField label="Colour" />
    </Fieldset>,
  );
  const toggle = screen.getByRole('button', { name: 'Look, Bold, blue' });
  expect(toggle.getAttribute('aria-expanded')).toBe('false');
  expect(screen.queryByRole('textbox', { name: 'Colour' })).toBeNull();
  // Its name is its name alone, with or without the line beside it.
  expect(screen.getByRole('group', { name: 'Look' })).toBeTruthy();
  await user.click(toggle);
  expect(screen.getByRole('button', { name: 'Look' }).getAttribute('aria-expanded')).toBe('true');
  expect(screen.getByRole('textbox', { name: 'Colour' })).toBeTruthy();
});

it('opens and closes as its owner says, when it keeps that', async () => {
  const user = userEvent.setup();
  const changes: boolean[] = [];
  render(
    <Fieldset legend="Look" isCollapsible isOpen onOpenChange={(open) => changes.push(open)}>
      <TextField label="Colour" />
    </Fieldset>,
  );
  await user.click(screen.getByRole('button', { name: 'Look' }));
  expect(changes).toEqual([false]);
  expect(screen.getByRole('textbox', { name: 'Colour' })).toBeTruthy();
});

it('is accessible', async () => {
  const { container } = render(
    <>
      <Fieldset legend="Address" description="Used for the map.">
        <TextField label="City" />
      </Fieldset>
      <Fieldset legend="Look" isFlat isCollapsible summary="Bold">
        <TextField label="Colour" />
      </Fieldset>
    </>,
  );
  await expectAccessible(container);
});
