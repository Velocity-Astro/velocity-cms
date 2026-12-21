import type { Contact, ContentTypeDef, Entry, EntryData, FormDef } from '@velocity-astro/cms-core';
import * as React from 'react';
import { createContext, useContext, useEffect, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';
import type { AdminClient } from '../client/admin-client.js';
import { useClient } from '../client/client-context.js';
import { usePluginEditorList } from '../client/queries.js';
import type { FieldControl, FieldControls } from '../fields/field-control.js';
import { useFieldControls } from '../fields/field-control.js';
import { paths } from '../app/paths.js';
import { pluginUi, type PluginUi } from './plugin-ui.js';

/** A plugin's way to its own addresses on the server, `/api/cms/plugins/<name>/…`, as the person signed in. */
export interface PluginEditorClient {
  get(path: string, query?: Readonly<Record<string, string>>): Promise<unknown>;
  post(path: string, body?: unknown): Promise<unknown>;
  put(path: string, body?: unknown): Promise<unknown>;
  delete(path: string, body?: unknown): Promise<unknown>;
}

/** A screen of a plugin's own, with a place in the sidebar. */
export interface PluginScreen {
  /** Its part of the address: lower-case letters, digits and dashes. */
  readonly id: string;
  /** Its name in the sidebar and at the top of the screen. */
  readonly label: string;
  /** A sentence under the name, on what the screen is for. */
  readonly description?: string;
  /**
   * Where the sidebar lists it. Left out, it is one of the places under Plugins. `main` gives it
   * a place of its own beside Home, for a screen people open every day, such as the site's
   * visitors. It is there only while the plugin is active, like everything a plugin adds.
   */
  readonly place?: 'plugins' | 'main';
  /** The icon beside its name, by its Lucide name, from the set the editor carries (the same as a block's). Left out, or one it does not carry, it gets the plain icon. */
  readonly icon?: string;
  readonly Component: ComponentType;
}

/** What a panel on an entry is given. */
export interface PluginEntryPanelProps {
  readonly type: ContentTypeDef;
  /** The saved entry, or `null` for one that has not been saved yet. */
  readonly entry: Entry | null;
  /** What is in the form now, by field id, saved or not. */
  readonly data: EntryData;
  /**
   * Tells the form what the panel holds that is the page's too, so it is saved with the page and
   * not with a button of the panel's own. Call it again whenever that changes. Left out by an
   * editor older than this: the panel then saves with a button of its own.
   */
  readonly onState?: (state: PluginEntryPanelState) => void;
}

/** What a panel on an entry tells the form it is on. */
export interface PluginEntryPanelState {
  /**
   * Saves what was typed in the panel and is not saved yet. Left out when nothing waits. The form
   * calls it when the page is saved, after the page; it rejects when it could not save.
   */
  readonly save?: () => Promise<void>;
  /** How many things in the panel are to fix, said on the tab the panel is on. */
  readonly problems?: number;
}

/** A card of a plugin's own beside an entry's fields. */
export interface PluginEntryPanel {
  readonly id: string;
  readonly title: string;
  /** The content types it shows on, by key. Left out, it shows on every entry. */
  readonly types?: readonly string[];
  /** Shows only on entries that have a page of their own on the site, never on a menu or the settings. */
  readonly pagesOnly?: boolean;
  readonly Component: ComponentType<PluginEntryPanelProps>;
}

/** What a panel on a contact is given: the contact as it is saved now. */
export interface PluginContactPanelProps {
  readonly contact: Contact;
}

/** A card of a plugin's own beside a contact's details, for those who may read contacts. */
export interface PluginContactPanel {
  readonly id: string;
  readonly title: string;
  readonly Component: ComponentType<PluginContactPanelProps>;
}

/** What a panel on a form is given: the form as it is saved now. */
export interface PluginFormPanelProps {
  readonly form: FormDef;
}

/** A card of a plugin's own on a form's screen, under its fields, for those who may change forms. */
export interface PluginFormPanel {
  readonly id: string;
  readonly title: string;
  readonly Component: ComponentType<PluginFormPanelProps>;
}

/**
 * A part of a plugin's own at the top of its settings window, above the settings it declared:
 * what the plugin knows of how it is set up, and what an owner does outside the editor (an
 * address to paste into another service, a connection to make). Drawn only while the plugin
 * runs, for owners, who alone open the window. It draws no card of its own: the window is one.
 */
export interface PluginSettingsPanel {
  readonly id: string;
  readonly Component: ComponentType;
}

/**
 * A part of a plugin's own on the editor's Home, under the figures at the top: what a person
 * should see first thing, such as how many visitors the site had. It draws its own `ui.Card`,
 * and draws nothing (`null`) when it has nothing to show the person signed in.
 */
export interface PluginHomeCard {
  readonly id: string;
  /**
   * What it is called where people choose what their Home shows, and on its frame while they
   * arrange it: "Visitors and search". Left out, the plugin's own name.
   */
  readonly label?: string;
  /**
   * How wide it starts. Left out, it is `wide`: the whole width; `half` cards that follow each
   * other, of one plugin or several, sit two to a row, and one on its own on a phone. Each person
   * may then give it the other width, move it among the rest of Home or hide it, and a hidden card
   * is not drawn at all, so it asks for nothing.
   */
  readonly size?: 'wide' | 'half';
  readonly Component: ComponentType;
}

/**
 * What a plugin's editor file is handed. This is the whole of what a plugin may use in the
 * editor, and every addition is a promise to plugin authors, so add to it deliberately.
 */
export interface PluginEditorApi {
  readonly name: string;
  /** The editor's own React. A plugin's file brings none: two would not share state. */
  readonly React: typeof React;
  /** The editor's design system, so a plugin's screens look and behave like the rest. */
  readonly ui: PluginUi;
  readonly client: PluginEditorClient;
  /**
   * Addresses in the editor, for a `ui.Link`. `screen` is one of the plugin's own screens, by its
   * id; `contact` is a contact's screen, for those who may read contacts; `settings` opens the
   * plugin's own settings window; `accounts` is Settings, Connected accounts, where an owner
   * connects the services the plugin named in its `accounts`.
   */
  readonly links: { entry(typeKey: string, entryId: string): string; screen(id: string): string; contact(contactId: string): string; settings(): string; accounts(): string };
  readonly register: {
    /** The control for a kind of field the plugin brought, under the name its field type gives as `editor`. */
    control(control: FieldControl): void;
    screen(screen: PluginScreen): void;
    entryPanel(panel: PluginEntryPanel): void;
    homeCard(card: PluginHomeCard): void;
    contactPanel(panel: PluginContactPanel): void;
    formPanel(panel: PluginFormPanel): void;
    settingsPanel(panel: PluginSettingsPanel): void;
  };
}

/** A plugin's editor file: its default export is run once, when the editor starts or the plugin is activated. */
export interface PluginEditorModule {
  readonly default: (editor: PluginEditorApi) => void;
}

/** Fetches a plugin's editor file by the plugin's name. */
export type PluginEditorLoader = (name: string) => Promise<PluginEditorModule>;

/** Loads the file the site serves beside the editor. */
export function sitePluginEditors(adminPath: string): PluginEditorLoader {
  const base = adminPath.endsWith('/') ? adminPath.slice(0, -1) : adminPath;
  return (name) => import(/* @vite-ignore */ new URL(`${base}/plugins/${encodeURIComponent(name)}.js`, location.origin).href) as Promise<PluginEditorModule>;
}

const PART = /^[a-z][a-z0-9-]{0,39}$/;

export interface PlacedScreen extends PluginScreen {
  readonly plugin: string;
}
export interface PlacedPanel extends PluginEntryPanel {
  readonly plugin: string;
}
export interface PlacedHomeCard extends PluginHomeCard {
  readonly plugin: string;
}
export interface PlacedContactPanel extends PluginContactPanel {
  readonly plugin: string;
}
export interface PlacedFormPanel extends PluginFormPanel {
  readonly plugin: string;
}
export interface PlacedSettingsPanel extends PluginSettingsPanel {
  readonly plugin: string;
}

interface Extensions {
  readonly screens: readonly PlacedScreen[];
  readonly panels: readonly PlacedPanel[];
  readonly homeCards: readonly PlacedHomeCard[];
  readonly contactPanels: readonly PlacedContactPanel[];
  readonly formPanels: readonly PlacedFormPanel[];
  readonly settingsPanels: readonly PlacedSettingsPanel[];
  /** Why a plugin's editor file added nothing, by plugin. */
  readonly problems: ReadonlyMap<string, string>;
  /** The plugins whose file has been run, or has failed. */
  readonly settled: ReadonlySet<string>;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Everything plugins have added to this editor. One per app. */
export class PluginExtensions {
  #state: Extensions = { screens: [], panels: [], homeCards: [], contactPanels: [], formPanels: [], settingsPanels: [], problems: new Map(), settled: new Set() };
  readonly #started = new Set<string>();
  readonly #listeners = new Set<() => void>();

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  readonly snapshot = () => this.#state;

  #set(next: Partial<Extensions>): void {
    this.#state = { ...this.#state, ...next };
    for (const listener of this.#listeners) listener();
  }

  /** Runs each named plugin's editor file once, and takes away what plugins no longer named had added. */
  follow(names: readonly string[], parts: { loader: PluginEditorLoader; client: AdminClient; controls: FieldControls }): void {
    const wanted = new Set(names);
    const gone = [...this.#started].filter((name) => !wanted.has(name));
    if (gone.length > 0) {
      for (const name of gone) this.#started.delete(name);
      this.#set({
        screens: this.#state.screens.filter((screen) => wanted.has(screen.plugin)),
        panels: this.#state.panels.filter((panel) => wanted.has(panel.plugin)),
        homeCards: this.#state.homeCards.filter((card) => wanted.has(card.plugin)),
        contactPanels: this.#state.contactPanels.filter((panel) => wanted.has(panel.plugin)),
        formPanels: this.#state.formPanels.filter((panel) => wanted.has(panel.plugin)),
        settingsPanels: this.#state.settingsPanels.filter((panel) => wanted.has(panel.plugin)),
        problems: new Map([...this.#state.problems].filter(([name]) => wanted.has(name))),
        settled: new Set([...this.#state.settled].filter((name) => wanted.has(name))),
      });
    }
    for (const name of names) {
      if (this.#started.has(name)) continue;
      this.#started.add(name);
      void this.#run(name, parts);
    }
  }

  async #run(name: string, { loader, client, controls }: { loader: PluginEditorLoader; client: AdminClient; controls: FieldControls }): Promise<void> {
    const screens: PlacedScreen[] = [];
    const panels: PlacedPanel[] = [];
    const homeCards: PlacedHomeCard[] = [];
    const contactPanels: PlacedContactPanel[] = [];
    const formPanels: PlacedFormPanel[] = [];
    const settingsPanels: PlacedSettingsPanel[] = [];
    const named = (what: string, id: unknown) => {
      if (typeof id !== 'string' || !PART.test(id)) throw new Error(`A ${what} needs an id of lower-case letters, digits and dashes, and "${String(id)}" is not one.`);
    };
    const api: PluginEditorApi = {
      name,
      React,
      ui: pluginUi,
      client: {
        get: (path, query) => client.callPlugin(name, 'GET', path, query ? { query } : {}),
        post: (path, body) => client.callPlugin(name, 'POST', path, { body }),
        put: (path, body) => client.callPlugin(name, 'PUT', path, { body }),
        delete: (path, body) => client.callPlugin(name, 'DELETE', path, { body }),
      },
      links: { entry: (typeKey, entryId) => paths.entry(typeKey, entryId), screen: (id) => paths.pluginScreen(name, id), contact: (contactId) => paths.contact(contactId), settings: () => paths.pluginSettings(name), accounts: () => paths.settings('accounts') },
      register: {
        // A control registered before, when the plugin was last active, is still there.
        control: (control) => void (controls.has(control.type) || controls.register(control)),
        screen: (screen) => {
          named('screen', screen.id);
          if (screen.place !== undefined && screen.place !== 'plugins' && screen.place !== 'main') throw new Error(`A screen's place is "plugins" or "main", and "${String(screen.place)}" is neither.`);
          screens.push({ ...screen, plugin: name });
        },
        entryPanel: (panel) => {
          named('panel', panel.id);
          panels.push({ ...panel, plugin: name });
        },
        homeCard: (card) => {
          named('card', card.id);
          if (card.size !== undefined && card.size !== 'wide' && card.size !== 'half') throw new Error(`A card's size is "wide" or "half", and "${String(card.size)}" is neither.`);
          if (card.label !== undefined && (typeof card.label !== 'string' || card.label.trim() === '' || card.label.length > 80)) throw new Error(`A card's label is a few words, and "${String(card.label)}" is not.`);
          homeCards.push({ ...card, plugin: name });
        },
        contactPanel: (panel) => {
          named('panel', panel.id);
          contactPanels.push({ ...panel, plugin: name });
        },
        formPanel: (panel) => {
          named('panel', panel.id);
          formPanels.push({ ...panel, plugin: name });
        },
        settingsPanel: (panel) => {
          named('panel', panel.id);
          settingsPanels.push({ ...panel, plugin: name });
        },
      },
    };
    let problem: string | null = null;
    try {
      const module = await loader(name);
      if (typeof module.default !== 'function') throw new Error('Its editor file has no default export to run.');
      module.default(api);
    } catch (error) {
      problem = messageOf(error);
    }
    // Switched off while its file was on the way: nothing of it is shown.
    if (!this.#started.has(name)) return;
    this.#set({
      // A file that failed part of the way adds nothing, so a plugin is never half there.
      ...(problem === null && { screens: [...this.#state.screens, ...screens], panels: [...this.#state.panels, ...panels], homeCards: [...this.#state.homeCards, ...homeCards], contactPanels: [...this.#state.contactPanels, ...contactPanels], formPanels: [...this.#state.formPanels, ...formPanels], settingsPanels: [...this.#state.settingsPanels, ...settingsPanels] }),
      ...(problem !== null && { problems: new Map([...this.#state.problems, [name, problem]]) }),
      settled: new Set([...this.#state.settled, name]),
    });
  }
}

const ExtensionsContext = createContext<{ extensions: PluginExtensions; loader: PluginEditorLoader } | null>(null);

export interface PluginExtensionsProviderProps {
  readonly extensions: PluginExtensions;
  readonly loader: PluginEditorLoader;
  readonly children: ReactNode;
}

export function PluginExtensionsProvider({ extensions, loader, children }: PluginExtensionsProviderProps) {
  return <ExtensionsContext value={{ extensions, loader }}>{children}</ExtensionsContext>;
}

function useExtensionsContext() {
  const context = useContext(ExtensionsContext);
  if (!context) throw new Error('Plugin extensions were asked for outside <AdminApp>. Render the screen inside it.');
  return context;
}

/** What plugins have added to the editor so far. */
export function usePluginExtensions(): Extensions {
  const { extensions } = useExtensionsContext();
  return useSyncExternalStore(extensions.subscribe, extensions.snapshot, extensions.snapshot);
}

/**
 * Loads the editor file of every running plugin that has one, for the person signed in. Answers
 * whether they have all been run, so the frame can wait a moment and no screen is drawn before
 * a plugin's control for one of its fields is there. A plugin whose file fails is left out, and
 * the editor carries on.
 */
export function useLoadPluginEditors(isSignedIn: boolean): boolean {
  const { extensions, loader } = useExtensionsContext();
  const client = useClient();
  const controls = useFieldControls();
  const editors = usePluginEditorList(isSignedIn);
  const { settled } = usePluginExtensions();
  const names = editors.data?.map((editor) => editor.name);
  const key = names?.join(',');

  useEffect(() => {
    if (key !== undefined) extensions.follow(key === '' ? [] : key.split(','), { loader, client, controls });
  }, [key, extensions, loader, client, controls]);

  // The list itself failing must not keep anyone out of the editor.
  if (!isSignedIn || editors.isError) return true;
  return names !== undefined && names.every((name) => settled.has(name));
}
