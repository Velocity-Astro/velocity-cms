import { act, cleanup, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { dismissToasts } from '@velocity-astro/cms-ui';
import { definePlugin } from '@velocity-astro/cms-core';
import { afterEach, expect, it, vi } from 'vitest';
import { AdminApp } from '../../app/AdminApp.js';
import { MEMORY_ACCOUNT_KEY } from '../../testing/memory-accounts.js';
import { renderApp } from '../../testing/render-app.js';
import { sampleContentTypes, sampleUser } from '../../testing/sample-content.js';

/** A plugin that works with Polar, so Polar is offered. */
const usesPolar = definePlugin({ name: 'shop', apiVersion: 1, label: { en: 'Shop' }, version: '1.0.0', permissions: [], enabledByDefault: true, accounts: [{ provider: 'polar', scopes: ['webhooks:write'] }], setup: () => undefined });

const left = vi.hoisted(() => ({ urls: [] as string[] }));
vi.mock('../../lib/leave-for.js', () => ({ leaveFor: (url: string) => void left.urls.push(url) }));

afterEach(() => {
  act(() => dismissToasts());
  left.urls.length = 0;
});

it('connects a service by signing in there, finishes when the browser comes back, and disconnects it', async () => {
  const user = userEvent.setup();
  const first = renderApp('/settings/accounts', { user: sampleUser, contentTypes: sampleContentTypes, plugins: [usesPolar] });
  const card = within(await screen.findByRole('region', { name: 'Connected accounts' }));
  const polar = within(await card.findByRole('row', { name: /Polar/ }));
  expect(polar.getByText('Not connected')).toBeTruthy();
  await user.click(polar.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByText('Opening Polar')).toBeTruthy();
  const [url] = left.urls;
  expect(url).toMatch(/^\/settings\/accounts\?state=/);

  // The service sends the owner back to this screen, with what it brought in the address.
  cleanup();
  renderAppAgain(first.client, url ?? '');
  expect(await screen.findByText('Polar connected')).toBeTruthy();
  const row = within(await screen.findByRole('row', { name: /Polar/ }));
  expect(row.getAllByText(/Connected to Lakeshore Realty/).length).toBeGreaterThan(0);
  expect(document.body.innerHTML).not.toContain('memory-polar-token');

  await user.click(row.getByRole('button', { name: 'Disconnect Polar' }));
  await user.click(await screen.findByRole('button', { name: 'Disconnect' }));
  expect(await screen.findByText('Polar disconnected')).toBeTruthy();
  expect((await first.client.listAccounts())[0]?.connection).toBeUndefined();
});

it('says so when the sign-in was not finished here', async () => {
  renderApp('/settings/accounts?state=made-up-state-0000&provider=polar&code=x', { user: sampleUser, contentTypes: sampleContentTypes, plugins: [usesPolar] });
  expect(await screen.findByText('Nothing was connected')).toBeTruthy();
});

it('connects a service with a pasted key, and shows what is wrong with one it refuses', async () => {
  const user = userEvent.setup();
  const { client } = renderApp('/settings/accounts', { user: sampleUser, contentTypes: sampleContentTypes, plugins: [usesPolar] });
  const polar = within(await screen.findByRole('row', { name: /Polar/ }));
  await user.click(polar.getByRole('button', { name: 'Use a key' }));
  const dialog = within(await screen.findByRole('dialog', { name: 'Connect Polar with a key' }));
  await user.type(dialog.getByLabelText(/^Key/), 'wrong');
  await user.click(dialog.getByRole('button', { name: 'Connect' }));
  expect(await dialog.findByText(/did not accept that key/)).toBeTruthy();
  await user.clear(dialog.getByLabelText(/^Key/));
  await user.type(dialog.getByLabelText(/^Key/), MEMORY_ACCOUNT_KEY);
  await user.click(dialog.getByRole('button', { name: 'Connect' }));
  expect(await screen.findByText('Polar connected')).toBeTruthy();
  expect((await client.listAccounts())[0]?.connection).toMatchObject({ via: 'key' });
});

/** The same site, opened again at another address, as a browser coming back from a sign-in would. */
function renderAppAgain(client: ReturnType<typeof renderApp>['client'], path: string) {
  return render(<AdminApp client={client} siteName="Lakeshore Realty" initialPath={path} />);
}
