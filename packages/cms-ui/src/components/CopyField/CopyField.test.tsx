import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { expectAccessible } from '../../testing/accessible.js';
import { CopyField } from './CopyField.js';

it('shows the value read-only and copies it whole', async () => {
  const user = userEvent.setup();
  const writeText = vi.fn(() => Promise.resolve());
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const { container } = render(<CopyField label="Webhook address" value="https://example.com/hook" copyLabel="Copy" copiedLabel="Copied" look="code" />);
  const field = screen.getByRole('textbox', { name: 'Webhook address' });
  expect((field as HTMLInputElement).value).toBe('https://example.com/hook');
  expect(field.hasAttribute('readonly')).toBe(true);
  await expectAccessible(container);
  await user.click(screen.getByRole('button', { name: 'Copy' }));
  expect(writeText).toHaveBeenCalledWith('https://example.com/hook');
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
});

it('says it copied only for a moment', async () => {
  vi.useFakeTimers();
  try {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true });
    render(<CopyField label="Address" value="x" copyLabel="Copy" copiedLabel="Copied" />);
    await act(async () => {
      screen.getByRole('button', { name: 'Copy' }).click();
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(2500);
    });
    expect(screen.getByRole('button', { name: 'Copy' })).toBeTruthy();
  } finally {
    vi.useRealTimers();
  }
});
