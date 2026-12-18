import { act, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import type { BlockDef, BlockValue } from '@velocity-astro/cms-core';
import { dismissToasts } from '@velocity-astro/cms-ui';
import { afterEach, expect, it } from 'vitest';
import type { MemoryAdminClient } from '../testing/memory-client.js';
import { renderApp } from '../testing/render-app.js';
import { samplePage, samplePagesType, sampleUser } from '../testing/sample-content.js';

const page = () => renderApp('/content/pages/p1', { user: sampleUser, contentTypes: [samplePagesType], entries: [samplePage()] });
const sections = async () => within(await screen.findByRole('group', { name: 'Sections' }));
const stored = async (client: MemoryAdminClient) => (await client.getEntry('p1')).data['f-body'] as BlockValue[];
const save = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole('button', { name: 'Save draft' }));
  expect(await screen.findByText('Draft saved')).toBeTruthy();
  await act(() => dismissToasts());
};
const choose = async (user: ReturnType<typeof userEvent.setup>, more: RegExp, action: string) => {
  await user.click(screen.getByRole('button', { name: more }));
  await user.click(await screen.findByRole('menuitem', { name: action }));
};

afterEach(() => act(() => dismissToasts()));

it('lists a page\'s sections closed, each by a few of its own words and then its kind', async () => {
  page();
  const list = await sections();
  const headings = list.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent);
  expect(headings).toEqual(['Sell for more, with less to doPage opening', 'How we workText', 'AustinMapNo longer used']);
  expect(list.queryByRole('textbox')).toBeNull();
});

it('opens a section to its block\'s own fields, and saves what is typed by field id', async () => {
  const user = userEvent.setup();
  const { client } = page();
  const list = await sections();
  await user.click(list.getByRole('button', { name: /^How we work/ }));
  expect(list.getByRole<HTMLInputElement>('textbox', { name: 'Heading' }).value).toBe('How we work');
  await user.type(list.getByRole('textbox', { name: 'Words' }), 'We start with a walk through the house.');
  await save(user);
  expect((await stored(client))[1]).toEqual({ id: 's2', block: 'b-text', data: { 'bf-text-title': 'How we work', 'bf-text-body': 'We start with a walk through the house.' } });
});

it('adds a section from the kinds the template has today, grouped, and opens it', async () => {
  const user = userEvent.setup();
  const { client } = page();
  const list = await sections();
  await user.click(list.getByRole('button', { name: 'Add section' }));
  const picker = within(await screen.findByRole('dialog', { name: 'Add a section' }));
  expect(picker.getAllByRole('group')).toHaveLength(3);
  expect(picker.getAllByRole('option').map((option) => option.textContent)).toEqual([
    "Page openingThe page's heading and a line under it.",
    'TextA heading with paragraphs under it.',
    'Call to actionA closing line with a button.',
  ]);
  // A kind the template has dropped cannot be added.
  expect(picker.queryByRole('option', { name: /^Map/ })).toBeNull();

  await user.click(picker.getByRole('option', { name: /^Call to action/ }));
  await user.type(await screen.findByRole('textbox', { name: 'Line' }), 'Ready when you are');
  await save(user);
  const body = await stored(client);
  expect(body).toHaveLength(4);
  expect(body[3]).toMatchObject({ block: 'b-cta', data: { 'bf-cta-title': 'Ready when you are' } });
  expect(body[3]?.id).not.toBe('');
});

it('shows a picture of each kind of section that has one', async () => {
  const user = userEvent.setup();
  const body = samplePagesType.fields.map((field) =>
    field.id === 'f-body'
      ? { ...field, options: { ...field.options, blocks: (field.options['blocks'] as BlockDef[]).map((block) => (block.id === 'b-text' ? { ...block, thumbnail: '/cms/blocks/text.webp' } : block)) } }
      : field,
  );
  renderApp('/content/pages/p1', { user: sampleUser, contentTypes: [{ ...samplePagesType, fields: body }], entries: [samplePage()] });
  await user.click((await sections()).getByRole('button', { name: 'Add section' }));
  const picker = within(await screen.findByRole('dialog', { name: 'Add a section' }));
  expect(picker.getByRole('option', { name: /^Text/ }).querySelector('img')?.getAttribute('src')).toBe('/cms/blocks/text.webp');
  expect(picker.getByRole('option', { name: /^Call to action/ }).querySelector('img')).toBeNull();
});

it('moves, duplicates and hides a section', async () => {
  const user = userEvent.setup();
  const { client } = page();
  const list = await sections();
  await choose(user, /^More for section 2, Text/, 'Move up');
  await choose(user, /^More for section 1, Text/, 'Duplicate');
  await choose(user, /^More for section 3, Page opening/, 'Hide from the site');
  expect(list.getByRole('button', { name: /^Sell for more.*Hidden$/ })).toBeTruthy();
  await save(user);

  const body = await stored(client);
  expect(body.map((section) => section.block)).toEqual(['b-text', 'b-text', 'b-hero', 'b-map']);
  expect(body[1]?.id).not.toBe('s2');
  expect(body[1]?.data).toEqual({ 'bf-text-title': 'How we work' });
  expect(body[2]?.hidden).toBe(true);

  await choose(user, /^More for section 3, Page opening/, 'Show on the site');
  await save(user);
  expect((await stored(client))[2]).not.toHaveProperty('hidden');
});

it('asks before removing a section that has something in it', async () => {
  const user = userEvent.setup();
  const { client } = page();
  await sections();
  await choose(user, /^More for section 2, Text/, 'Remove');
  const question = within(await screen.findByRole('alertdialog', { name: 'Remove this text section?' }));
  await user.click(question.getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
  expect(screen.getByRole('button', { name: /^How we work/ })).toBeTruthy();

  await choose(user, /^More for section 2, Text/, 'Remove');
  await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove section' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: /^How we work/ })).toBeNull());
  await save(user);
  expect((await stored(client)).map((section) => section.id)).toEqual(['s1', 's3']);
});

it('keeps a section whose kind the template dropped, says why it is off the site, and lets it go', async () => {
  const user = userEvent.setup();
  const { client } = page();
  const list = await sections();
  await user.click(list.getByRole('button', { name: /^Austin/ }));
  expect(list.getByText(/no longer has this kind of section/)).toBeTruthy();
  expect(list.queryByRole('textbox')).toBeNull();
  await user.click(list.getByRole('button', { name: /^More for section 3, Map/ }));
  expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).toEqual(['Move up', 'Move down', 'Remove']);
  await user.keyboard('{Escape}');

  // Saving something else leaves it as it was.
  await user.type(screen.getByRole('textbox', { name: 'Title' }), '!');
  await save(user);
  expect((await stored(client))[2]).toEqual({ id: 's3', block: 'b-map', data: { 'bf-map-place': 'Austin' } });
});

it('shows why a page could not be published on the section and on the field inside it', async () => {
  const user = userEvent.setup();
  page();
  const list = await sections();
  await user.click(list.getByRole('button', { name: 'Add section' }));
  await user.click(await screen.findByRole('option', { name: /^Call to action/ }));
  await user.click(await screen.findByRole('button', { name: /^Call to action/ }));
  await user.click(screen.getByRole('button', { name: 'Publish' }));

  expect(await screen.findByText('Not published')).toBeTruthy();
  // Closed, the section says something inside needs fixing.
  expect(await list.findByText('1 thing to fix in this section.')).toBeTruthy();
  await user.click(list.getByRole('button', { name: /^Call to action/ }));
  const line = list.getByRole('textbox', { name: 'Line' });
  expect(line.getAttribute('aria-invalid')).toBe('true');
  expect(list.getByText('Fill this in before publishing.')).toBeTruthy();

  await user.type(line, 'Ready when you are');
  await waitFor(() => expect(line.getAttribute('aria-invalid')).toBeNull());
});

it('opens one section at a time, and goes from one to the next without going back to the list', async () => {
  const user = userEvent.setup();
  page();
  const list = await sections();
  await user.click(list.getByRole('button', { name: /^Sell for more/ }));
  expect(list.getByText('Section 1 of 3')).toBeTruthy();
  await user.click(list.getByRole('button', { name: /^How we work/ }));
  // Opening the second closed the first.
  expect(list.getByRole('button', { name: /^Sell for more/ }).getAttribute('aria-expanded')).toBe('false');
  expect(list.getByRole('button', { name: /^How we work/ }).getAttribute('aria-expanded')).toBe('true');
  // At the bottom of the open section, and again in its header.
  const [, next] = list.getAllByRole('button', { name: 'Next section' });
  expect(next).toBeDefined();
  if (next) await user.click(next);
  expect(list.getByRole('button', { name: /^How we work/ }).getAttribute('aria-expanded')).toBe('false');
  expect(list.getByRole('button', { name: /^Austin/ }).getAttribute('aria-expanded')).toBe('true');
  expect(list.getByText('Section 3 of 3')).toBeTruthy();
  for (const button of list.getAllByRole('button', { name: 'Next section' })) expect(button).toHaveProperty('disabled', true);
  const [previous] = list.getAllByRole('button', { name: 'Previous' });
  if (previous) await user.click(previous);
  expect(list.getByRole('button', { name: /^How we work/ }).getAttribute('aria-expanded')).toBe('true');

  // Jump to goes straight to any section; All sections closes the open one.
  await user.click(list.getByRole('button', { name: 'Jump to' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Sell for more/ }));
  expect(list.getByRole('button', { name: /^Sell for more/ }).getAttribute('aria-expanded')).toBe('true');
  await user.click(list.getByRole('button', { name: 'All sections' }));
  expect(list.queryAllByRole('button', { expanded: true })).toHaveLength(0);
});

it('adds a section between two others, where it was asked for', async () => {
  const user = userEvent.setup();
  const { client } = page();
  const list = await sections();
  await user.click(list.getByRole('button', { name: 'Add a section after section 1' }));
  await user.click(within(await screen.findByRole('dialog', { name: 'Add a section' })).getByRole('option', { name: /^Call to action/ }));
  // A new section has no words yet, so it says so in the list.
  expect(await list.findByRole('heading', { name: /^Call to action.*No heading/ })).toBeTruthy();
  await save(user);
  expect((await stored(client)).map((section) => section.block)).toEqual(['b-hero', 'b-cta', 'b-text', 'b-map']);
});

it('starts a new page with no sections and says how to begin', async () => {
  renderApp('/content/pages/new', { user: sampleUser, contentTypes: [samplePagesType], entries: [] });
  expect(await (await sections()).findByText('No sections yet. Add the first one to start the page.')).toBeTruthy();
});

it('fills a place inside a section with sections of its own, from the blocks that place takes', async () => {
  const user = userEvent.setup();
  const words = { id: 'bf-note-words', key: 'words', type: 'text', label: { en: 'Note' }, required: false, translated: false, options: {} };
  const note: BlockDef = { id: 'b-note', key: 'note', label: { en: 'Note' }, fields: [words] };
  const row: BlockDef = { id: 'b-row', key: 'row', label: { en: 'Row' }, fields: [{ ...words, id: 'bf-row-left', key: 'left', type: 'blocks', label: { en: 'Left column' }, options: { blocks: [note] } }] };
  const type = { ...samplePagesType, fields: samplePagesType.fields.map((field) => (field.id === 'f-body' ? { ...field, options: { ...field.options, blocks: [...(field.options['blocks'] as BlockDef[]), row] } } : field)) };
  const entry = samplePage();
  const { client } = renderApp('/content/pages/p1', { user: sampleUser, contentTypes: [type], entries: [{ ...entry, data: { ...entry.data, 'f-body': [{ id: 'r1', block: 'b-row', data: {} }] } }] });
  const list = await sections();
  await user.click(list.getByRole('button', { name: /^Row/ }));
  const left = within(await screen.findByRole('group', { name: 'Left column' }));
  await user.click(left.getByRole('button', { name: 'Add section' }));
  // Only what the column takes is offered: not the page's own blocks.
  expect(screen.queryByRole('option', { name: /^Text/ })).toBeNull();
  await user.click(await screen.findByRole('option', { name: /^Note/ }));
  await user.type(await left.findByRole('textbox', { name: 'Note' }), 'In the left column');
  await save(user);
  const [saved] = await stored(client);
  expect(saved?.data['bf-row-left']).toMatchObject([{ block: 'b-note', data: { 'bf-note-words': 'In the left column' } }]);
});

it('closes a group that is only how a section looks to its name and what is set, and keeps one still to write open', async () => {
  const user = userEvent.setup();
  const text = (id: string, key: string, label: string) => ({ id, key, type: 'text', label: { en: label }, required: false, translated: false, options: {} });
  const look = { id: 'bf-promo-look', key: 'look', type: 'group', label: { en: 'Look' }, required: false, translated: false, options: { fields: [{ ...text('bf-promo-tone', 'tone', 'Tone'), type: 'select', options: { choices: ['Plain', 'Bold'] } }] } };
  const button = { id: 'bf-promo-button', key: 'button', type: 'group', label: { en: 'Button' }, required: false, translated: false, options: { fields: [text('bf-promo-label', 'label', 'Button words')] } };
  const promo: BlockDef = { id: 'b-promo', key: 'promo', label: { en: 'Promo' }, fields: [text('bf-promo-title', 'title', 'Heading'), look, button] };
  const type = { ...samplePagesType, fields: samplePagesType.fields.map((field) => (field.id === 'f-body' ? { ...field, options: { ...field.options, blocks: [promo] } } : field)) };
  const entry = samplePage();
  const data = { 'bf-promo-title': 'Spring offer', 'bf-promo-look': { 'bf-promo-tone': 'Bold' } };
  renderApp('/content/pages/p1', { user: sampleUser, contentTypes: [type], entries: [{ ...entry, data: { ...entry.data, 'f-body': [{ id: 'q1', block: 'b-promo', data }] } }] });
  const list = await sections();
  await user.click(list.getByRole('button', { name: /^Spring offer/ }));
  const closed = list.getByRole('button', { name: 'Look, Bold' });
  expect(closed.getAttribute('aria-expanded')).toBe('false');
  expect(list.queryByRole('button', { name: /^Tone/ })).toBeNull();
  // Its button words are not written yet, so that group shows what to fill in.
  expect(list.getByRole('button', { name: 'Button' }).getAttribute('aria-expanded')).toBe('true');
  expect(list.getByRole('textbox', { name: 'Button words' })).toBeTruthy();

  await user.click(closed);
  expect(list.getByRole('button', { name: 'Look' }).getAttribute('aria-expanded')).toBe('true');
});
