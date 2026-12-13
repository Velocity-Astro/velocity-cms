import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { DemoBar } from './DemoBar.js';

const example = (onHide: () => void) => (
  <DemoBar
    label="Restaurant template demo"
    navLabel="This demo"
    hideLabel="Hide this bar"
    onHide={onHide}
    links={[
      { id: 'site', label: 'Site', href: '/' },
      { id: 'admin', label: 'Admin', href: '/admin', isCurrent: true },
      { id: 'buy', label: 'Buy the template', href: 'https://example.com/buy/restaurant/', isPrimary: true },
    ]}
  />
);

it('says what is being tried and leads to each place it names', () => {
  render(example(() => undefined));
  expect(screen.getByText('Restaurant template demo')).toBeTruthy();
  const nav = screen.getByRole('navigation', { name: 'This demo' });
  expect(nav).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Site' }).getAttribute('href')).toBe('/');
  expect(screen.getByRole('link', { name: 'Buy the template' }).getAttribute('href')).toBe('https://example.com/buy/restaurant/');
  expect(screen.getByRole('link', { name: 'Admin' }).getAttribute('aria-current')).toBe('page');
});

it('is hidden with its button, by keyboard or pointer', async () => {
  const user = userEvent.setup();
  const hidden: string[] = [];
  render(example(() => hidden.push('hidden')));
  // The links first, then the button.
  for (let step = 0; step < 4; step += 1) await user.tab();
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Hide this bar' }));
  await user.keyboard('{Enter}');
  await user.click(screen.getByRole('button', { name: 'Hide this bar' }));
  expect(hidden).toEqual(['hidden', 'hidden']);
});

it('has no accessibility violations', async () => {
  const { container } = render(example(() => undefined));
  await expectAccessible(container);
});
