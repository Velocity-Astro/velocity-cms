import { render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryAdminClient } from '../testing/memory-client.js';
import { renderApp } from '../testing/render-app.js';
import { AdminApp } from './AdminApp.js';
import { sampleContentTypes, sampleEntries, sampleForms, sampleSubmissions, sampleUser } from '../testing/sample-content.js';

const signedIn = (role: 'owner' | 'editor' | 'author' = 'owner') => ({
  user: { ...sampleUser, role },
  contentTypes: sampleContentTypes,
  entries: sampleEntries(),
  forms: sampleForms,
  submissions: sampleSubmissions,
});

it('opens the search from the bar and goes where the person chooses', async () => {
  const user = userEvent.setup();
  renderApp('/', signedIn());
  await user.click(await screen.findByRole('button', { name: 'Search' }));
  const search = within(await screen.findByRole('dialog', { name: 'Search and commands' }));
  await user.keyboard('agen');
  expect(search.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['AgentsContent', 'New in Agents']);
  await user.click(search.getByRole('menuitem', { name: /^Agents/ }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Agents' })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: 'Search and commands' })).toBeNull();
});

it('opens the search with Ctrl or Command and K, wherever the person is', async () => {
  const user = userEvent.setup();
  renderApp('/content/listings', signedIn());
  await screen.findByRole('heading', { level: 1, name: 'Listings' });
  await user.keyboard('{Control>}k{/Control}');
  expect(await screen.findByRole('dialog', { name: 'Search and commands' })).toBeTruthy();
  await user.keyboard('{Escape}');
  await user.keyboard('{Meta>}k{/Meta}');
  expect(await screen.findByRole('dialog', { name: 'Search and commands' })).toBeTruthy();
});

it('starts a new entry from the search', async () => {
  const user = userEvent.setup();
  renderApp('/', signedIn());
  await user.keyboard('{Control>}k{/Control}');
  await user.click(await screen.findByRole('menuitem', { name: 'New in Listings' }));
  expect(await screen.findByRole('textbox', { name: /^Slug/ })).toBeTruthy();
});

it('offers only the places a person may go', async () => {
  const user = userEvent.setup();
  renderApp('/', signedIn('author'));
  await user.keyboard('{Control>}k{/Control}');
  const search = within(await screen.findByRole('dialog', { name: 'Search and commands' }));
  const offered = search.getAllByRole('menuitem').map((item) => item.textContent);
  expect(offered).toContain('TrashContent');
  for (const hidden of ['Forms', 'Contacts', 'Deals', 'People', 'Content types']) expect(offered.some((words) => words?.startsWith(hidden))).toBe(false);
});

it('finds an entry by what it holds, such as part of its address, and opens it', async () => {
  const user = userEvent.setup();
  renderApp('/', signedIn());
  await user.keyboard('{Control>}k{/Control}');
  const search = within(await screen.findByRole('dialog', { name: 'Search and commands' }));
  await user.keyboard('santa fe');
  const found = await search.findByRole('menuitem', { name: /907 Mesa Verde Lane/ });
  expect(found.textContent).toBe('907 Mesa Verde LaneListings');
  await user.click(found);
  expect(await screen.findByRole('textbox', { name: /^Slug/ })).toHaveProperty('value', '907-mesa-verde-lane');
});

it('finds an entry in several languages once, in the editor\'s language', async () => {
  const user = userEvent.setup();
  const [english] = sampleEntries().filter((entry) => entry.id === 'e3');
  if (!english) throw new Error('No e3');
  const spanish = { ...english, id: 'e3-es', locale: 'es', slug: 'mesa-verde-es', updatedAt: new Date().toISOString(), data: { ...english.data, 'f-title': '907 Mesa Verde (es)' } };
  renderApp('/', { ...signedIn(), entries: [...sampleEntries(), spanish] });
  await user.keyboard('{Control>}k{/Control}');
  const search = within(await screen.findByRole('dialog', { name: 'Search and commands' }));
  await user.keyboard('mesa verde');
  await search.findByRole('menuitem', { name: /907 Mesa Verde Lane/ });
  expect(search.queryByRole('menuitem', { name: /\(es\)/ })).toBeNull();
});

it('finds a contact by name or email for an owner or an editor, and never for an author', async () => {
  const user = userEvent.setup();
  const { unmount } = renderApp('/', signedIn('editor'));
  await user.keyboard('{Control>}k{/Control}');
  let search = within(await screen.findByRole('dialog', { name: 'Search and commands' }));
  await user.keyboard('ana@exa');
  await user.click(await search.findByRole('menuitem', { name: /Ana Ruiz/ }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Ana Ruiz' })).toBeTruthy();
  unmount();

  renderApp('/', signedIn('author'));
  await user.keyboard('{Control>}k{/Control}');
  search = within(await screen.findByRole('dialog', { name: 'Search and commands' }));
  await user.keyboard('ana');
  expect(await search.findByText('Nothing matches that.')).toBeTruthy();
  expect(search.queryByRole('menuitem', { name: /Ana Ruiz/ })).toBeNull();
});

it('lists the parts every page shows apart from the content, and the settings\' pages under Settings only', async () => {
  const single = (key: string, label: string, place: { sitePart?: true; inSettings?: true }) => ({ id: `type-${key}`, key, kind: 'single' as const, label: { en: label }, fields: [], ...place });
  renderApp('/content/listings', {
    ...signedIn(),
    contentTypes: [...sampleContentTypes, single('site-header-footer', 'Header and footer', { sitePart: true }), single('settings', 'Business details', { inSettings: true })],
  });
  await screen.findByRole('heading', { level: 1, name: 'Listings' });
  const parts = within(screen.getAllByRole('group', { name: 'Across the site' })[0] as HTMLElement);
  expect(parts.getByRole('link', { name: 'Header and footer' })).toBeTruthy();
  const collections = within(screen.getAllByRole('group', { name: 'Collections' })[0] as HTMLElement);
  expect(collections.queryByRole('link', { name: 'Header and footer' })).toBeNull();
  expect(collections.getByRole('link', { name: 'Listings' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Business details' })).toBeNull();
});

it('keeps the column of places beside a single page, which has no list to come back to', async () => {
  const header = { id: 'type-site-header-footer', key: 'site-header-footer', kind: 'single' as const, label: { en: 'Header and footer' }, fields: [], sitePart: true as const };
  renderApp('/content/site-header-footer', { ...signedIn(), contentTypes: [...sampleContentTypes, header] });
  expect((await screen.findAllByRole('button', { name: /Publish/ })).length).toBeGreaterThan(0);
  const parts = within((await screen.findAllByRole('group', { name: 'Across the site' }))[0] as HTMLElement);
  expect(parts.getByRole('link', { name: 'Header and footer' }).getAttribute('aria-current')).toBe('page');
});

it('gives an entry of a list the width, with no column of places beside it', async () => {
  const header = { id: 'type-site-header-footer', key: 'site-header-footer', kind: 'single' as const, label: { en: 'Header and footer' }, fields: [], sitePart: true as const };
  renderApp('/content/listings/e1', { ...signedIn(), contentTypes: [...sampleContentTypes, header] });
  expect((await screen.findAllByRole('button', { name: /Publish/ })).length).toBeGreaterThan(0);
  expect(screen.queryByRole('group', { name: 'Across the site' })).toBeNull();
});

const demoBar = {
  label: 'Restaurant template demo',
  links: [
    { label: 'Template page', href: 'https://deployvelocity.com/premium/restaurant/', primary: false, secondary: true },
    { label: 'Buy the template', href: 'https://deployvelocity.com/buy/restaurant/', primary: true, secondary: false },
  ],
};
const demoApp = (demo: boolean) => (
  <AdminApp
    client={new MemoryAdminClient({ ...signedIn(), user: { ...sampleUser, ...(demo && { demo: true as const }) } })}
    siteName="Lakeshore Realty"
    initialPath="/"
    demoBar={demoBar}
  />
);

it('shows a public demo\'s shared person the way back to the site and how to buy, until they hide it', async () => {
  sessionStorage.clear();
  const user = userEvent.setup();
  render(demoApp(true));
  const bar = within(await screen.findByRole('navigation', { name: 'This demo' }));
  expect(screen.getByText('Restaurant template demo')).toBeTruthy();
  expect(bar.getAllByRole('link').map((link) => link.textContent)).toEqual(['Site', 'Admin', 'Template page', 'Buy the template']);
  expect(bar.getByRole('link', { name: 'Site' }).getAttribute('href')).toBe('/');
  expect(bar.getByRole('link', { name: 'Buy the template' }).getAttribute('href')).toBe('https://deployvelocity.com/buy/restaurant/');
  await user.click(screen.getByRole('button', { name: 'Hide this bar' }));
  expect(screen.queryByRole('navigation', { name: 'This demo' })).toBeNull();
  sessionStorage.clear();
});

it('shows the demo\'s strip to nobody else', async () => {
  sessionStorage.clear();
  render(demoApp(false));
  await screen.findByRole('navigation', { name: 'Main' });
  expect(screen.queryByRole('navigation', { name: 'This demo' })).toBeNull();
});

describe('asking for a passkey', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  it('asks someone with no passkey to add one, once, and closes once it is added', async () => {
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
    const user = userEvent.setup();
    const first = renderApp('/', signedIn());
    const ask = await screen.findByRole('dialog', { name: 'Add a passkey to sign in next time' });
    await user.click(within(ask).getByRole('button', { name: 'Add passkey' }));
    expect(await screen.findByText('Passkey added')).toBeTruthy();
    expect(screen.queryByRole('dialog', { name: 'Add a passkey to sign in next time' })).toBeNull();
    expect(await first.client.listPasskeys()).toHaveLength(1);
    first.unmount();
    // Asked once in this browser, even when the passkey is later removed.
    renderApp('/', signedIn());
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('dialog', { name: 'Add a passkey to sign in next time' })).toBeNull();
  });

  it('is put off with "Not now", and never asks the demo\'s shared person or a browser with no passkeys', async () => {
    vi.stubGlobal('PublicKeyCredential', function PublicKeyCredential() {});
    const user = userEvent.setup();
    const first = renderApp('/', signedIn());
    await user.click(within(await screen.findByRole('dialog', { name: 'Add a passkey to sign in next time' })).getByRole('button', { name: 'Not now' }));
    first.unmount();
    localStorage.clear();
    const demo = render(demoApp(true));
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('dialog', { name: 'Add a passkey to sign in next time' })).toBeNull();
    demo.unmount();
    vi.unstubAllGlobals();
    renderApp('/', signedIn());
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('dialog', { name: 'Add a passkey to sign in next time' })).toBeNull();
  });
});
