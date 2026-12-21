import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { AdminApp, type AdminAppProps } from '../../app/AdminApp.js';
import { MemoryAdminClient, type MemoryAdminClientOptions } from '../../testing/memory-client.js';
import { sampleContentTypes } from '../../testing/sample-content.js';

const CODE = 'plum-harbor-1937-lantern';

const renderSetup = (options: MemoryAdminClientOptions = {}, props: Partial<AdminAppProps> = {}) => {
  const client = new MemoryAdminClient({ setupCode: CODE, contentTypes: sampleContentTypes, ...options });
  render(<AdminApp client={client} siteName="Lakeshore Realty" initialPath="/content/listings" setup={{ needsOwner: true, keys: ['code', 'secret'] }} {...props} />);
  return client;
};

const fill = async (user: ReturnType<typeof userEvent.setup>, values: { code?: string; name?: string; email?: string }) => {
  if (values.code !== undefined) await user.type(await screen.findByLabelText(/^Setup code/), values.code);
  if (values.name !== undefined) await user.type(screen.getByRole('textbox', { name: 'Your name' }), values.name);
  if (values.email !== undefined) await user.type(screen.getByRole('textbox', { name: /^Your email/ }), values.email);
};

it('opens a site nobody can sign in to on the setup screen, and says what the code is', async () => {
  renderSetup();
  expect(await screen.findByRole('heading', { level: 1, name: 'Set up Lakeshore Realty' })).toBeTruthy();
  expect(screen.getByText(/VELOCITY_CMS_SETUP_CODE from your hosting settings\. The site's secret, VELOCITY_CMS_SECRET, works too\./)).toBeTruthy();
  expect(screen.getByText('This screen closes for good once the site has an owner.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Email me a sign-in link' })).toBeNull();
});

it('makes the person the owner with the code, signs them in at once and opens the editor', async () => {
  const user = userEvent.setup();
  renderSetup();
  await fill(user, { code: CODE, name: 'Dana', email: 'Dana@Example.com' });
  await user.click(screen.getByRole('button', { name: 'Create owner and sign in' }));
  expect((await screen.findAllByRole('alertdialog', { name: 'Welcome, Dana' })).length).toBeGreaterThan(0);
  expect(await screen.findByRole('heading', { level: 1, name: /, Dana$/ })).toBeTruthy();
});

it('tells someone with no email set up to add a passkey next', async () => {
  const user = userEvent.setup();
  renderSetup({}, { sendsEmail: false });
  await fill(user, { code: CODE, name: 'Dana', email: 'dana@example.com' });
  await user.keyboard('{Enter}');
  // Messages are one list for the whole page, so an earlier test's may still be there.
  const welcomes = await screen.findAllByRole('alertdialog', { name: 'Welcome, Dana' });
  expect(welcomes.some((welcome) => welcome.textContent?.includes('Add a passkey so you can sign in again'))).toBe(true);
});

it('names each missing field, and sends nothing', async () => {
  const user = userEvent.setup();
  const client = renderSetup();
  await user.click(await screen.findByRole('button', { name: 'Create owner and sign in' }));
  expect(screen.getByText('Enter the setup code.')).toBeTruthy();
  expect(screen.getByText('Enter your name.')).toBeTruthy();
  expect(screen.getByText('Enter your email address.')).toBeTruthy();
  expect(await client.getSession()).toBeNull();
});

it('writes a wrong code under the code, and keeps what was typed', async () => {
  const user = userEvent.setup();
  const client = renderSetup();
  await fill(user, { code: 'not-the-code', name: 'Dana', email: 'dana@example.com' });
  await user.keyboard('{Enter}');
  expect(await screen.findByText(/That is not this site's setup code/)).toBeTruthy();
  expect((screen.getByRole('textbox', { name: 'Your name' }) as HTMLInputElement).value).toBe('Dana');
  expect(await client.getSession()).toBeNull();
});

it('hands over to sign-in when someone else set the site up first', async () => {
  const user = userEvent.setup();
  const client = renderSetup();
  await client.setUpSite({ code: CODE, name: 'Ben', email: 'ben@example.com' });
  await client.signOut();
  await fill(user, { code: CODE, name: 'Dana', email: 'dana@example.com' });
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeTruthy();
  expect(await screen.findByRole('alertdialog', { name: /already has people who can sign in/ })).toBeTruthy();
});

it('says how to give the site a code when nothing unlocks the screen', async () => {
  renderSetup({}, { setup: { needsOwner: true, keys: [] } });
  expect(await screen.findByRole('heading', { level: 1, name: 'This site has no owner yet' })).toBeTruthy();
  expect(screen.getByText('npx velocity-cms owner you@example.com "Your name"')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Create owner and sign in' })).toBeNull();
});

it('lets an owner sign in with the code while the site sends no email', async () => {
  const user = userEvent.setup();
  const client = renderSetup({}, { sendsEmail: false, setup: { needsOwner: false, keys: ['code'] } });
  await client.setUpSite({ code: CODE, name: 'Dana', email: 'dana@example.com' });
  await client.signOut();
  await user.click(await screen.findByRole('button', { name: 'Sign in with the setup code' }));
  await user.type(screen.getByRole('textbox', { name: 'Email' }), 'dana@example.com');
  await user.type(screen.getByLabelText(/^Setup code/), 'wrong-code-here');
  await user.keyboard('{Enter}');
  expect(await screen.findByText(/That is not this site's setup code/)).toBeTruthy();
  await user.clear(screen.getByLabelText(/^Setup code/));
  await user.type(screen.getByLabelText(/^Setup code/), `${CODE}{Enter}`);
  expect(await screen.findByRole('heading', { level: 1, name: /, Dana$/ })).toBeTruthy();
});

it('offers no code sign-in on a site that sends email', async () => {
  render(<AdminApp client={new MemoryAdminClient({ setupCode: CODE })} siteName="Lakeshore Realty" initialPath="/sign-in" setup={{ needsOwner: false, keys: ['code'] }} />);
  await screen.findByRole('heading', { level: 1, name: 'Sign in' });
  expect(screen.queryByRole('button', { name: 'Sign in with the setup code' })).toBeNull();
});
