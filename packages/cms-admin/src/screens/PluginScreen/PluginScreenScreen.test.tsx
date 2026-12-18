import { definePlugin } from '@velocity-astro/cms-core';
import { screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, it } from 'vitest';
import type { PluginEditorApi, PluginEditorLoader } from '../../plugins/plugin-editor.js';
import { renderApp } from '../../testing/render-app.js';
import { sampleContentTypes, sampleEntries, sampleForms, sampleSubmissions, sampleUser } from '../../testing/sample-content.js';

const site = (options = {}) => ({ user: sampleUser, contentTypes: sampleContentTypes, entries: sampleEntries(), ...options });

/** A plugin as a site would have it: a count kept on the server, and an editor file that shows it. */
const counter = () =>
  definePlugin({
    name: 'counter',
    apiVersion: 1,
    label: { en: 'Counter' },
    editor: 'served by the site',
    setup(plugin) {
      plugin.routes.add('GET', '/count', async () => ({ count: (await plugin.store.get('count')) ?? 0 }));
      plugin.routes.add('POST', '/count', async () => {
        const count = Number((await plugin.store.get('count')) ?? 0) + 1;
        await plugin.store.set('count', count);
        return { count };
      });
    },
  });

/** What that plugin's editor file would do, written as its author would: with what it is handed and nothing else. */
function counterEditor({ React, ui, client, links, register }: PluginEditorApi) {
  const h = React.createElement;
  function CounterScreen() {
    const [count, setCount] = React.useState<number | null>(null);
    React.useEffect(() => void client.get('/count').then((answer) => setCount((answer as { count: number }).count)), []);
    return h(
      ui.Stack,
      { gap: 4 },
      h(ui.Text, null, count === null ? 'Counting' : `Counted ${count}`),
      h(ui.Button, { onPress: () => void client.post('/count').then((answer) => setCount((answer as { count: number }).count)), children: 'Count one more' }),
    );
  }
  function Broken(): never {
    throw new Error('The plugin lost its place.');
  }
  register.screen({ id: 'count', label: 'Counter', description: 'How many times the button was pressed.', Component: CounterScreen });
  register.screen({ id: 'broken', label: 'Broken screen', Component: Broken });
  register.entryPanel({
    id: 'length',
    title: 'Length',
    types: ['listings'],
    Component: ({ data, type }) => h(ui.Text, null, `${Object.keys(data).length} of ${type.fields.length} fields filled in`),
  });
  register.entryPanel({ id: 'address', title: 'Where it is', pagesOnly: true, Component: ({ type }) => h(ui.Text, null, type.urlPattern ?? '') });
  register.homeCard({ id: 'today', Component: () => h(ui.Card, { title: 'Counted today', children: h(ui.Link, { href: links.screen('count'), children: 'Open the counter' }) }) });
}

const editors: PluginEditorLoader = async (name) => {
  if (name !== 'counter') throw new Error(`No file for ${name}.`);
  return { default: counterEditor };
};

it('gives a plugin\'s screen a place in the sidebar, and lets it talk to its own addresses', async () => {
  const user = userEvent.setup();
  renderApp('/', site({ plugins: [counter()] }), editors);

  // The rail's Plugins opens the page where an owner manages them, never a plugin's own screen.
  await user.click(await screen.findByRole('link', { name: 'Plugins' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Plugins' })).toBeTruthy();
  await user.click(await screen.findByRole('link', { name: 'Counter' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Counter' })).toBeTruthy();
  // Plugins have a section of their own on the rail: the way to manage them, then their screens, in its column.
  const rail = within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link').map((link) => link.textContent);
  expect(rail.slice(-2)).toEqual(['Plugins', 'Settings']);
  const links = within(screen.getByRole('navigation', { name: 'Plugins' })).getAllByRole('link').map((link) => link.textContent);
  expect(links).toEqual(['Manage plugins', 'Counter', 'Broken screen']);
  expect(screen.getByText('How many times the button was pressed.')).toBeTruthy();
  expect(await screen.findByText('Counted 0')).toBeTruthy();

  await user.click(screen.getByRole('button', { name: 'Count one more' }));
  expect(await screen.findByText('Counted 1')).toBeTruthy();
});

it('keeps a plugin\'s fault to its own part of the screen, with a way to try again', async () => {
  renderApp('/plugins/counter/broken', site({ plugins: [counter()] }), editors);
  expect(await screen.findByText('The plugin lost its place.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  // The frame around it carries on.
  expect(screen.getByRole('link', { name: 'Media' })).toBeTruthy();
});

it('says so at the address of a screen no plugin added', async () => {
  renderApp('/plugins/counter/nothing', site({ plugins: [counter()] }), editors);
  expect(await screen.findByText('This screen is not here')).toBeTruthy();
});

it('shows a plugin\'s panel beside an entry of the types it names', async () => {
  const entries = sampleEntries();
  const listing = entries.find((entry) => entry.typeId === sampleContentTypes.find((type) => type.key === 'listings')?.id);
  renderApp(`/content/listings/${listing?.id ?? ''}`, site({ plugins: [counter()], entries }), editors);
  const panel = within((await screen.findByRole('heading', { name: 'Length' })).closest('section') ?? document.body);
  expect(panel.getByText(/fields filled in/)).toBeTruthy();
  // A panel for pages shows on an entry that has a page of its own.
  expect(await screen.findByRole('heading', { name: 'Where it is' })).toBeTruthy();
});

it('leaves a panel for pages off an entry with no page of its own', async () => {
  const entries = sampleEntries();
  const listing = entries.find((entry) => entry.typeId === sampleContentTypes.find((type) => type.key === 'listings')?.id);
  // Listings as a site might keep them for a list on another page: no address of their own.
  const contentTypes = sampleContentTypes.map(({ urlPattern, ...type }) => (type.key === 'listings' ? type : { ...type, ...(urlPattern !== undefined && { urlPattern }) }));
  renderApp(`/content/listings/${listing?.id ?? ''}`, site({ plugins: [counter()], entries, contentTypes }), editors);
  expect(await screen.findByRole('heading', { name: 'Length' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Where it is' })).toBeNull();
});

it('says on the Plugins screen what an active plugin adds, and opens its screen from there', async () => {
  const user = userEvent.setup();
  renderApp('/plugins', site({ plugins: [counter()] }), editors);
  const row = within(await screen.findByRole('region', { name: /Counter/ }));
  expect(row.getByText('Adds the "Counter" screen in the sidebar, the "Broken screen" screen in the sidebar, the "Length" panel on entries, the "Where it is" panel on entries.')).toBeTruthy();
  await user.click(row.getByRole('button', { name: 'Open Counter' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'Counter' })).toBeTruthy();
});

it('takes a plugin\'s screens away when an owner switches it off, and brings them back', async () => {
  const user = userEvent.setup();
  renderApp('/plugins', site({ plugins: [counter()] }), editors);
  await user.click(await screen.findByRole('switch', { name: 'Counter is active' }));
  await waitFor(() => expect(screen.queryByRole('link', { name: 'Counter' })).toBeNull());
  await user.click(screen.getByRole('switch', { name: 'Counter is active' }));
  expect(await screen.findByRole('link', { name: 'Counter' })).toBeTruthy();
});

it('carries on without a plugin whose editor file cannot be loaded, and tells the owner', async () => {
  renderApp('/plugins', site({ plugins: [counter()] }), async () => {
    throw new Error('The file was not found.');
  });
  const row = within(await screen.findByRole('region', { name: /Counter/ }));
  expect(row.getByText('Its part of the editor could not be loaded: The file was not found.')).toBeTruthy();
  expect(screen.queryByRole('link', { name: 'Counter' })).toBeNull();
});

it('puts a plugin\'s card on Home, with a link to one of its screens', async () => {
  renderApp('/', site({ plugins: [counter()] }), editors);
  const link = await screen.findByRole('link', { name: 'Open the counter' });
  expect(link.getAttribute('href')).toContain('/plugins/counter/count');
  expect(screen.getByText('Counted today')).toBeTruthy();
});

/** A plugin whose screen is opened every day: beside Home, with cards side by side on Home. */
const dashboard = () => definePlugin({ name: 'visits', apiVersion: 1, label: { en: 'Visits' }, editor: 'served by the site', setup: () => undefined });
function dashboardEditor({ React, ui, register }: PluginEditorApi) {
  const h = React.createElement;
  register.screen({ id: 'overview', label: 'Visits', place: 'main', icon: 'chart-line', Component: () => h(ui.Text, null, 'Every visit') });
  register.screen({ id: 'setup', label: 'Visits setup', Component: () => h(ui.Text, null, 'Setting up') });
  register.homeCard({ id: 'pages', size: 'half', Component: () => h(ui.Card, { title: 'Pages seen' }) });
  register.homeCard({ id: 'places', size: 'half', Component: () => h(ui.Card, { title: 'Places' }) });
}
const dashboardEditors: PluginEditorLoader = async (name) => {
  if (name !== 'visits') throw new Error(`No file for ${name}.`);
  return { default: dashboardEditor };
};

it('lists a plugin\'s main screen beside Home, apart from its other screens under Plugins', async () => {
  const user = userEvent.setup();
  renderApp('/', site({ plugins: [dashboard()] }), dashboardEditors);
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  const rail = (await within(nav).findAllByRole('link')).map((link) => link.textContent);
  expect(rail.slice(0, 2)).toEqual(['Home', 'Visits']);
  await user.click(within(nav).getByRole('link', { name: 'Visits' }));
  expect(await screen.findByText('Every visit')).toBeTruthy();
  expect(within(nav).getByRole('link', { name: 'Visits' }).getAttribute('aria-current')).toBe('page');
  // Plugins is not where this screen is.
  expect(within(nav).getByRole('link', { name: 'Plugins' }).getAttribute('aria-current')).toBeNull();
  await user.click(within(nav).getByRole('link', { name: 'Plugins' }));
  const links = within(await screen.findByRole('navigation', { name: 'Plugins' })).getAllByRole('link').map((link) => link.textContent);
  expect(links).toEqual(['Manage plugins', 'Visits setup']);
});

it('puts half cards on Home side by side', async () => {
  renderApp('/', site({ plugins: [dashboard()] }), dashboardEditors);
  const pages = await screen.findByText('Pages seen');
  const places = screen.getByText('Places');
  // The two share one row.
  const row = (element: HTMLElement) => element.closest('[class*="grid-cols"]');
  expect(row(pages)).not.toBeNull();
  expect(row(pages)).toBe(row(places));
});

/** A plugin that adds to contacts and forms, as a payments plugin would. */
const ledger = () => definePlugin({ name: 'ledger', apiVersion: 1, label: { en: 'Ledger' }, editor: 'served by the site', setup: () => undefined });
const ledgerEditors: PluginEditorLoader = async () => ({
  default: ({ React, ui, register }: PluginEditorApi) => {
    const h = React.createElement;
    register.contactPanel({ id: 'paid', title: 'Paid', Component: ({ contact }) => h(ui.Text, null, `Nothing paid by ${contact.email}`) });
    register.formPanel({ id: 'price', title: 'Price', Component: ({ form }) => h(ui.Text, null, `The price of ${form.key}`) });
  },
});
const crm = { user: sampleUser, contentTypes: sampleContentTypes, forms: sampleForms, submissions: sampleSubmissions, plugins: [ledger()] };

it('shows a plugin\'s card on a contact, given the contact', async () => {
  const user = userEvent.setup();
  renderApp('/contacts', crm, ledgerEditors);
  await user.click(await screen.findByRole('row', { name: /Ana Ruiz/ }));
  expect(await screen.findByRole('heading', { name: 'Paid' })).toBeTruthy();
  expect(screen.getByText('Nothing paid by ana@example.com')).toBeTruthy();
});

it('adds a plugin\'s tab to a form for those who may change forms', async () => {
  const user = userEvent.setup();
  renderApp('/forms', crm, ledgerEditors);
  await user.click(await within(await screen.findByRole('grid', { name: 'Forms' })).findByRole('row', { name: /Contact us/ }));
  await user.click(await screen.findByRole('tab', { name: 'Price' }));
  expect(await screen.findByText('The price of contact')).toBeTruthy();
});

it('says on the Plugins screen that a plugin adds to contacts and forms', async () => {
  renderApp('/plugins', crm, ledgerEditors);
  const row = within(await screen.findByRole('region', { name: /Ledger/ }));
  expect(await row.findByText('Adds the "Paid" panel on contacts, the "Price" tab on forms.')).toBeTruthy();
});

it('draws a plugin\'s own part at the top of its settings, with links to a contact and its settings', async () => {
  const shop = definePlugin({ name: 'shop', apiVersion: 1, label: { en: 'Shop' }, editor: 'served by the site', secrets: [{ key: 'apiKey', label: { en: 'API key' } }], setup: () => undefined });
  const shopEditors: PluginEditorLoader = async () => ({
    default: ({ React, ui, links, register }: PluginEditorApi) => {
      const h = React.createElement;
      register.settingsPanel({ id: 'address', Component: () => h(ui.Stack, { gap: 2 }, h(ui.Text, null, 'Paste this address into the shop.'), h(ui.Link, { href: links.contact('c1'), children: 'A buyer' }), h(ui.Text, null, links.settings())) });
    },
  });
  renderApp('/plugins?settings=shop', { ...crm, plugins: [shop] }, shopEditors);
  expect(await screen.findByText('Paste this address into the shop.')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'A buyer' }).getAttribute('href')).toMatch(/\/contacts\/c1$/);
  expect(screen.getByText('/plugins?settings=shop')).toBeTruthy();
  expect(screen.getByText('API key')).toBeTruthy();
});

/** A plugin whose panel holds something of the page's own, saved with the page's Save button. */
const noter = () =>
  definePlugin({
    name: 'noter',
    apiVersion: 1,
    label: { en: 'Noter' },
    editor: 'served by the site',
    setup(plugin) {
      plugin.routes.add('GET', '/note', async () => ({ note: (await plugin.store.get('note')) ?? '' }));
      plugin.routes.add('PUT', '/note', async (request) => {
        const note = String((request.body as { note?: unknown } | undefined)?.note ?? '');
        await plugin.store.set('note', note);
        return { note };
      });
    },
  });

function noterEditor({ React, ui, client, register }: PluginEditorApi) {
  const h = React.createElement;
  register.entryPanel({
    id: 'note',
    title: 'Note',
    types: ['listings'],
    Component: ({ onState }) => {
      const [saved, setSaved] = React.useState('');
      const [typed, setTyped] = React.useState('');
      const latest = React.useRef(() => Promise.resolve());
      latest.current = () => client.put('/note', { note: typed }).then((answer) => setSaved((answer as { note: string }).note));
      const save = React.useCallback(() => latest.current(), []);
      const waits = typed !== saved;
      const problems = typed.length > 10 ? 1 : 0;
      React.useEffect(() => onState?.({ ...(waits && { save }), problems }), [onState, waits, problems, save]);
      return h(ui.Stack, { gap: 2 }, h(ui.TextField, { label: 'Note for the team', value: typed, onChange: setTyped }), h(ui.Text, null, `Kept: ${saved}`));
    },
  });
}

it('saves what is typed in a plugin\'s panel with the page, from the page\'s own Save button', async () => {
  const user = userEvent.setup();
  const entries = sampleEntries();
  const listing = entries.find((entry) => entry.typeId === sampleContentTypes.find((type) => type.key === 'listings')?.id);
  renderApp(`/content/listings/${listing?.id ?? ''}`, site({ plugins: [noter()], entries }), async (name) => {
    if (name !== 'noter') throw new Error(`No file for ${name}.`);
    return { default: noterEditor };
  });
  const note = await screen.findByRole('textbox', { name: 'Note for the team' });
  const [save] = screen.getAllByRole('button', { name: 'Save draft' });
  expect(save).toHaveProperty('disabled', true);
  await user.type(note, 'Call back');
  await waitFor(() => expect(save).toHaveProperty('disabled', false));
  if (save) await user.click(save);
  expect(await screen.findByText('Kept: Call back')).toBeTruthy();
  await waitFor(() => expect(save).toHaveProperty('disabled', true));
});
