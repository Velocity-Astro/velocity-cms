import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { StatusList } from './StatusList.js';

it('says each thing and where it stands in words, with the dot hidden from screen readers', async () => {
  const { container } = render(
    <StatusList
      label="Status"
      items={[
        { id: 'orders', label: 'Orders', value: 'Receiving', tone: 'success' },
        { id: 'google', label: 'Google Analytics', value: 'Needs a secret', tone: 'warning' },
      ]}
    />,
  );
  const list = screen.getByRole('list', { name: 'Status' });
  const items = screen.getAllByRole('listitem');
  expect(items).toHaveLength(2);
  expect(items[1]?.textContent).toBe('Google AnalyticsNeeds a secret');
  expect(list.querySelectorAll('[aria-hidden]')).toHaveLength(2);
  await expectAccessible(container);
});
