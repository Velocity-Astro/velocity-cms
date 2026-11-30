import { render, screen, within } from '@testing-library/react';
import { Clock } from 'lucide-react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { DetailList } from './DetailList.js';

const items = [
  { id: 'received', label: 'Received', value: '2 hours ago', icon: Clock },
  { id: 'page', label: 'Sent from', value: '/sell/', help: 'The page the form was on.' },
];

it('is a list of terms, each with its value', () => {
  render(<DetailList label="Details" items={items} />);
  const list = screen.getByLabelText('Details');
  expect(list.tagName).toBe('DL');
  const terms = within(list).getAllByRole('term').map((term) => term.textContent);
  expect(terms).toEqual(['Received', 'Sent from']);
  expect(within(list).getAllByRole('definition')[1]?.textContent).toBe('/sell/The page the form was on.');
});

it('keeps the line breaks of what someone wrote, as text', () => {
  render(<DetailList layout="stacked" items={[{ id: 'message', label: 'Message', value: 'Hello.\n<b>Call</b> any time.' }]} />);
  const value = screen.getByRole('definition');
  expect(value.textContent).toBe('Hello.\n<b>Call</b> any time.');
  expect(value.querySelector('b')).toBeNull();
  expect(value.getAttribute('class')).toContain('whitespace-pre-line');
});

it('hides its icons from screen readers', () => {
  const { container } = render(<DetailList items={items} />);
  expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

it('has no accessibility violations', async () => {
  const { container } = render(<DetailList label="Details" items={items} />);
  await expectAccessible(container);
  const stacked = render(<DetailList layout="stacked" items={items} />);
  await expectAccessible(stacked.container);
});
