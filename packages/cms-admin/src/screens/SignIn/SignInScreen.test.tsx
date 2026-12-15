import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { AdminApp } from '../../app/AdminApp.js';
import { MemoryAdminClient } from '../../testing/memory-client.js';
import { renderApp } from '../../testing/render-app.js';
import { sampleContentTypes, sampleEntries, sampleUser } from '../../testing/sample-content.js';

it('sends anyone who is not signed in to the sign-in screen', async () => {
  renderApp('/content/listings');
  expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy();
  expect(screen.getByText('Lakeshore Realty')).toBeTruthy();
});

it('asks for a sign-in link and says to check email, without saying whether the address is known', async () => {
  const user = userEvent.setup();
  const { client } = renderApp('/sign-in');
  await user.type(await screen.findByRole('textbox', { name: 'Email' }), ' dana@example.com ');
  await user.click(screen.getByRole('button', { name: 'Email me a sign-in link' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Check your email' })).toBeTruthy();
  expect(screen.getByText(/If dana@example.com belongs to someone on this site/)).toBeTruthy();
  expect(client.linkRequests).toEqual(['dana@example.com']);
});

it('explains a missing or malformed address on the field, and sends nothing', async () => {
  const user = userEvent.setup();
  const { client } = renderApp('/sign-in');
  await user.click(await screen.findByRole('button', { name: 'Email me a sign-in link' }));
  expect(screen.getByText('Enter your email address.')).toBeTruthy();
  await user.type(screen.getByRole('textbox', { name: 'Email' }), 'dana');
  await user.keyboard('{Enter}');
  expect(screen.getByText('Enter an email address, such as name@example.com.')).toBeTruthy();
  expect(screen.getByRole('textbox', { name: 'Email' }).getAttribute('aria-invalid')).toBe('true');
  expect(client.linkRequests).toEqual([]);
});

it('lets someone go back and use a different address', async () => {
  const user = userEvent.setup();
  renderApp('/sign-in');
  await user.type(await screen.findByRole('textbox', { name: 'Email' }), 'dana@example.com{Enter}');
  await user.click(await screen.findByRole('button', { name: 'Use a different email' }));
  expect(screen.getByRole('textbox', { name: 'Email' })).toBeTruthy();
});

it('shows what the server said when the link could not be sent', async () => {
  const user = userEvent.setup();
  const { client } = renderApp('/sign-in');
  const field = await screen.findByRole('textbox', { name: 'Email' });
  client.failNextWith = 'Too many attempts. Wait a minute and try again.';
  await user.type(field, 'dana@example.com{Enter}');
  expect(await screen.findByText('Too many attempts. Wait a minute and try again.')).toBeTruthy();
});

it('signs in with a passkey and opens the editor', async () => {
  const user = userEvent.setup();
  renderApp('/sign-in', { passkeyUser: sampleUser, contentTypes: sampleContentTypes });
  await user.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));
  expect(await screen.findByRole('heading', { level: 1, name: /, Dana$/ })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Account\s*Dana/ })).toBeTruthy();
  expect(await screen.findByRole('alertdialog', { name: 'Signed in as Dana' })).toBeTruthy();
});

it('says so when the passkey does not work, and stays on the screen', async () => {
  const user = userEvent.setup();
  renderApp('/sign-in');
  await user.click(await screen.findByRole('button', { name: 'Sign in with a passkey' }));
  expect(await screen.findByText('The passkey did not work. Try again, or use a sign-in link instead.')).toBeTruthy();
});

it('skips the sign-in screen for someone already signed in', async () => {
  renderApp('/sign-in', { user: sampleUser, contentTypes: sampleContentTypes });
  expect(await screen.findByRole('heading', { level: 1, name: /, Dana$/ })).toBeTruthy();
});

it('explains a sign-in link that no longer works, and offers a new one', async () => {
  renderApp('/sign-in?link=expired');
  expect(await screen.findByText('That sign-in link has expired or was already used. Ask for a new one below.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Email me a sign-in link' })).toBeTruthy();
});

it('shows the sign-in screen when the session has ended and the next request is refused', async () => {
  const user = userEvent.setup();
  const { client } = renderApp('/content/listings', { user: sampleUser, contentTypes: sampleContentTypes, entries: sampleEntries() });
  await screen.findByRole('grid', { name: 'Listings' });
  // The session ends somewhere else: another tab, or its time ran out.
  await client.signOut();
  await user.click(screen.getByRole('link', { name: 'Agents' }));
  expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  const message = await screen.findByRole('alertdialog', { name: 'You were signed out' });
  expect(message.textContent).toContain('Your session ended. Sign in again to continue.');
});

it('says when the site sends no email yet, and how to get a link instead', async () => {
  const user = userEvent.setup();
  render(<AdminApp client={new MemoryAdminClient()} siteName="Lakeshore Realty" sendsEmail={false} initialPath="/sign-in" />);
  expect(await screen.findByText('Email is not set up on this site yet')).toBeTruthy();
  expect(screen.getByText('npx velocity-cms link you@example.com')).toBeTruthy();
  await user.type(screen.getByRole('textbox', { name: 'Email' }), 'dana@example.com{Enter}');
  expect(await screen.findByRole('heading', { level: 1, name: 'Check your email' })).toBeTruthy();
  expect(screen.getByText('Email is not set up on this site yet')).toBeTruthy();
});

it('says nothing about email on a site that sends it', async () => {
  renderApp('/sign-in');
  await screen.findByRole('heading', { level: 1, name: 'Sign in' });
  expect(screen.queryByText('Email is not set up on this site yet')).toBeNull();
});
