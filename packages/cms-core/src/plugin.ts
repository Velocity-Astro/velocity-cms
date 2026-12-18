import { DemoRefusedError, type AccessControl, type Actor, type Permission } from './access.js';
import { ACCOUNT_PROVIDERS, isAccountProvider, type AccountAnswer, type AccountProvider, type AccountRequest, type PluginAccountDef } from './accounts.js';
import type { PublishCheck, PublishChecks } from './checks.js';
import { defineFields, type NewField } from './define-fields.js';
import { CmsError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from './errors.js';
import { EVENT_NEEDS, type CmsEvents, type EventBus } from './events.js';
import type { FieldType } from './field-type.js';
import type { PageHeadRule, PageHeads, PageRedirectRule } from './pages.js';
import { liveFields, type EntryData, type FieldDef, type FormDef, type LocalizedText, type Submission, type Timestamp } from './model.js';
import { isPrivateAddress } from './net.js';
import type { Clock, IdGenerator, Later, NameLookup, PluginStore } from './ports.js';
import type { Registry } from './registry.js';
import { SecretSeal } from './seal.js';
import { toPublicData, validateData } from './schema-builder.js';
import type { AccountService, AccountWants } from './services/account-service.js';
import type { ContactService } from './services/contact-service.js';
import type { ContentService } from './services/content-service.js';
import type { DealService } from './services/deal-service.js';
import type { FormService } from './services/form-service.js';
import type { PipelineService } from './services/pipeline-service.js';
import type { SchemaService } from './services/schema-service.js';
import type { SubmissionService } from './services/submission-service.js';

/** The version of the plugin surface this CMS offers. A plugin says which one it was written for. */
export const PLUGIN_API_VERSION = 1;

/** What a plugin may ask for. People are never a plugin's to manage, and neither are other plugins. */
export const PLUGIN_PERMISSIONS: readonly Permission[] = ['schema:write', 'entry:read', 'entry:write', 'entry:publish', 'submission:read', 'contact:read', 'contact:manage'];

const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/**
 * A plugin, as its package describes it. Plain data and one function: write it with
 * `definePlugin`, and name its file or package in the site's `plugins`.
 *
 * ```ts
 * export default definePlugin({
 *   name: 'ratings',
 *   apiVersion: 1,
 *   label: { en: 'Ratings' },
 *   setup(cms) {
 *     cms.fields.register(new RatingField());
 *   },
 * });
 * ```
 */
export interface PluginDefinition {
  /** What the plugin is called everywhere: lower-case letters, digits and dashes, starting with a letter. */
  readonly name: string;
  /** The plugin surface it was written for. See `PLUGIN_API_VERSION`. */
  readonly apiVersion: number;
  /** Its name as people read it. */
  readonly label: LocalizedText;
  readonly description?: LocalizedText;
  /** The plugin's own version, shown beside its name. */
  readonly version?: string;
  /** What it does to content, as itself. Leave out for a plugin that changes nothing. */
  readonly permissions?: readonly Permission[];
  /**
   * What an owner can set, described as fields are. The editor draws the form, and the plugin
   * reads the answers with `cms.settings.get()`. A key or a password does not belong here: name
   * it in `secrets`.
   */
  readonly settings?: readonly NewField[];
  /**
   * How the settings are grouped in the editor, each group under a short heading, in order. A
   * setting no group names is shown first, under no heading. Leave out for one plain list.
   */
  readonly settingsSections?: readonly PluginSettingsSection[];
  /**
   * The keys and passwords an owner gives the plugin, such as another service's API key. Each is
   * kept sealed, is never sent back to the editor once saved, and is read with
   * `cms.secrets.get(key)`.
   */
  readonly secrets?: readonly PluginSecretDef[];
  /**
   * The accounts on other services it works with, such as Polar or Stripe, and the fewest
   * scopes it needs of each. An owner connects each once, under Settings, Connected accounts,
   * by signing in there; the plugin then sends requests through `cms.accounts` and never holds
   * the tokens.
   */
  readonly accounts?: readonly PluginAccountDef[];
  /**
   * Whether it runs before an owner has chosen. A plugin a developer named in the site's config
   * does, which is the default. A plugin that ships with the CMS says `false`: it is listed as
   * available, and an owner activates it in the editor.
   */
  readonly enabledByDefault?: boolean;
  /**
   * What the plugin adds to the editor, as the text of one prebuilt JavaScript module. The site
   * serves it at `/admin/plugins/<name>.js` while the plugin is on, and the editor runs its
   * default export with `{ React, ui, client, register }`. It must bring no React of its own:
   * it uses the one it is handed. In a site's own plugin, `import editor from './editor.js?raw'`.
   */
  readonly editor?: string;
  /** Runs when the plugin is switched on: at the site's start, or when an owner activates it. Whatever it throws switches the plugin off. */
  setup(cms: PluginContext): void | Promise<void>;
}

/** A key or a password a plugin asks an owner for. */
export interface PluginSecretDef {
  readonly key: string;
  readonly label: LocalizedText;
  /** Where to find it, behind a tip beside its name. */
  readonly help?: LocalizedText;
  /** True when the plugin works without it, so the editor says it is optional. */
  readonly optional?: boolean;
}

/** One group of a plugin's settings, under a short heading. */
export interface PluginSettingsSection {
  /** Unique among the plugin's groups. */
  readonly key: string;
  /** A few words: "Search results". */
  readonly label: LocalizedText;
  /** At most one short line under the heading. */
  readonly caption?: LocalizedText;
  /** The settings it holds, by key, in order. */
  readonly fields: readonly string[];
}

/** A secret as the editor is told of it: whether one is saved, never what it is. */
export interface PluginSecretInfo extends PluginSecretDef {
  readonly isSet: boolean;
}

/**
 * Part of one plugin that another now does, such as sales tracking, which began in Analytics and
 * is a plugin of its own since. The host moves what an owner saved for that part once, when the
 * site starts, so nobody pastes a key again and an address a provider was given keeps working.
 * It is the host's: a plugin cannot ask for another's secrets, and a site names its moves when it
 * loads its plugins (`PluginHost.load`).
 */
export interface PluginMove {
  /** The plugin the part was in. */
  readonly from: string;
  /** The plugin that does it now. */
  readonly to: string;
  /** Secrets of `from`, by their key there, and the key they are kept under in `to`. Each goes only where `to` holds none yet. */
  readonly secrets?: Readonly<Record<string, string>>;
  /** `from`'s own values that belonged to the part, and are taken away from it: a key, or a prefix ending in `*`. */
  readonly forget?: readonly string[];
  /** Callbacks of `from` (by path) that `to` answers now (at its path), so an address given out before still works. */
  readonly callbacks?: Readonly<Record<string, string>>;
}

/** `waiting`: to be tried, or tried again. `done`: it worked. `failed`: given up on after the last try. */
export type PluginTaskStatus = 'waiting' | 'done' | 'failed';

/** One piece of work a plugin asked to have done, as an owner sees it. What it carried is never shown. */
export interface PluginTask {
  readonly id: string;
  /** The kind of work, as the plugin named it. */
  readonly kind: string;
  /** What it is, in the plugin's words, such as the address something is sent to. Never anyone's data. */
  readonly label?: string;
  readonly status: PluginTaskStatus;
  /** How many times it has been tried. */
  readonly attempts: number;
  readonly createdAt: Timestamp;
  /** When it is tried next, while it waits. */
  readonly nextAt?: Timestamp;
  readonly finishedAt?: Timestamp;
  /** Why the last try failed. */
  readonly lastError?: string;
  /** Whether an owner can have a failed one tried again: what it carried is still kept. */
  readonly canRetry: boolean;
}

/** Does one piece of work. Whatever it throws counts as a failed try, and the work is tried again later. */
export type PluginTaskRunner = (payload: unknown, task: { readonly id: string; readonly attempt: number }) => void | Promise<void>;

/** How long after each failed try the next one waits. After the last, the work is given up on. */
/** One value a plugin's tool takes, described so an agent knows what to send. */
export interface PluginToolParam {
  /** A `list` is a list of objects, each holding the values named in `items`. */
  readonly type: 'string' | 'number' | 'boolean' | 'list';
  /** What it is, for the agent: what to send and where it comes from. */
  readonly description: string;
  readonly required?: boolean;
  /** For text: the only values it takes. */
  readonly choices?: readonly string[];
  /** For a number: the least and the most it takes. */
  readonly min?: number;
  readonly max?: number;
  /** For text: the longest it may be. */
  readonly maxLength?: number;
  /** For a list: the values each of its objects holds, each a string, a number or a boolean. */
  readonly items?: Readonly<Record<string, PluginToolParam>>;
  /** For a list: how many objects it may hold at most. */
  readonly maxItems?: number;
}

/** What a tool is handed when an agent calls it. */
export interface PluginToolCall {
  /** Who called it: an agent's token, acting as the person who made it. Pass it to a service to act as them. */
  readonly actor: Actor;
  can(permission: Permission): boolean;
}

/**
 * A tool an AI agent can call over the site's MCP server, beside the CMS's own. It is listed as
 * `<plugin>_<name>`, and only while the plugin runs. What it is sent is checked against `input`
 * before `run` sees it, and whatever `run` returns is handed to the agent as JSON.
 */
export interface PluginToolDef {
  /** Lower-case letters, digits and underscores, starting with a letter. */
  readonly name: string;
  readonly title: string;
  /** What it does and when to use it, for the agent. */
  readonly description: string;
  readonly input?: Readonly<Record<string, PluginToolParam>>;
  /** True for a tool that changes nothing. */
  readonly readOnly?: boolean;
  /** What the caller must hold. Reading content, unless it says otherwise. */
  readonly requires?: Permission;
  run(input: Readonly<Record<string, unknown>>, call: PluginToolCall): unknown;
}

/** A plugin's tool as the MCP server lists it. */
export interface PluginToolInfo {
  readonly name: string;
  readonly plugin: string;
  readonly title: string;
  readonly description: string;
  /** What it takes, as JSON Schema. */
  readonly inputSchema: Record<string, unknown>;
  readonly readOnly: boolean;
}

export const TASK_RETRY_AFTER_MS: readonly number[] = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000, 12 * 3_600_000];
/** How long a failed piece of work keeps what it carried, so an owner can have it tried again. */
export const TASK_KEPT_MS = 7 * 24 * 3_600_000;
/** How many finished pieces of work a plugin's history shows. */
export const TASK_HISTORY = 50;

/** Gives a plugin's description its type, and nothing else. */
export function definePlugin(plugin: PluginDefinition): PluginDefinition {
  return plugin;
}

/**
 * What a plugin is handed in `setup`: the CMS's public surface, and no more. Everything a plugin
 * changes goes through the same services as the editor, as `actor`.
 */
export interface PluginContext {
  readonly name: string;
  /** Who the plugin is when it calls a service. It holds the permissions the plugin declared. */
  readonly actor: Actor;
  /** Adds a kind of field. It registers exactly as the built-in ones do. */
  readonly fields: { register(type: FieldType): void };
  /**
   * Listens to what happens. A listener that fails is caught and noted; the change it heard of
   * stands. Where the host allows it (`useLater`), a listener hears after the person who made the
   * change has been answered, except of a contact or submissions deleted, which it hears before.
   */
  readonly events: { on<K extends keyof CmsEvents>(event: K, listener: (payload: CmsEvents[K]) => void | Promise<void>): () => void };
  /**
   * Adds a rule an entry must pass before it is published. It answers with what is wrong, by
   * field key, and the editor shows each on its field. A check that fails by accident is caught
   * and noted, and does not hold the publish back.
   */
  readonly checks: { add(when: 'publish', check: PublishCheck): () => void };
  /** What the owner set, by field key. Read it when it is needed, not once in `setup`: it can change. */
  readonly settings: {
    get(): Promise<Record<string, unknown>>;
    /**
     * Says, when an owner opens the plugin's settings, what the plugin knows about them now: a
     * note under a field ("Google already lists this site as verified"), and fields that are not
     * needed today, which the editor folds away unless they hold a value. Asked as the owner who
     * opened them. One that fails leaves the settings as they are.
     */
    explain(explain: (actor: Actor) => Promise<Readonly<Record<string, PluginSettingNote>>>): void;
  };
  /**
   * Small values of the plugin's own, kept in the site's database. No other plugin can read them.
   * `list` gives every value whose key starts with `prefix`, by key.
   */
  readonly store: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<void>;
    remove(key: string): Promise<void>;
    list(prefix: string): Promise<Record<string, unknown>>;
  };
  /**
   * Keys and passwords, kept sealed with the site's secret. `get` reads what an owner saved under
   * one of the plugin's `secrets`, or what the plugin kept itself, and answers `undefined` when
   * nothing is. `set` and `remove` are for what the plugin is handed by another service, such as
   * a token it is given when an owner connects an account: one it did not declare in `secrets` is
   * never listed in the editor, so an owner cannot overwrite it there either. Nothing ever sends
   * one back to the editor.
   */
  readonly secrets: { get(key: string): Promise<string | undefined>; set(key: string, value: string): Promise<void>; remove(key: string): Promise<void> };
  /**
   * The accounts on other services the site is connected to, for the services the plugin named
   * in `accounts` and no other. `request` sends a request to the service's own API (a path, never
   * a host) with the connection's tokens, renewed when they expire: the plugin never sees them.
   * `isConnected` says whether an owner connected it; `onConnected` runs each time one does, to
   * set up what the plugin needs there (such as a webhook), and is caught and noted when it fails.
   */
  readonly accounts: {
    isConnected(provider: AccountProvider): Promise<boolean>;
    request(provider: AccountProvider, request: AccountRequest): Promise<AccountAnswer>;
    onConnected(provider: AccountProvider, listener: () => void | Promise<void>): () => void;
  };
  /**
   * The world outside the site. `isPublic` says whether a host's name leads only to public
   * addresses: ask before sending anything to an address a person typed, since a public name can
   * point at a machine beside the site. A site that cannot look names up answers yes; a name that
   * leads nowhere, or anywhere private, answers no.
   */
  readonly net: { isPublic(host: string): Promise<boolean> };
  /**
   * Work that must not be lost when it fails once, such as sending something to another service.
   * `define` names a kind of work and what does it; `add` asks for one piece of it. It is tried
   * at once (where the host allows it, just after the request that asked is answered), and when
   * the runner throws, again after a minute, then at longer waits for about a day, before it is
   * given up on. An owner sees each piece under Plugins, by its `label`, and
   * can have a failed one tried again. What it carries (`payload`, anything JSON can hold) is
   * kept in the site's database until the work is done. A piece of work may run twice, so give
   * the other side its `id` to tell.
   */
  readonly tasks: {
    define(kind: string, run: PluginTaskRunner): void;
    add(kind: string, payload: unknown, options?: { readonly label?: string }): Promise<void>;
  };
  /**
   * The site's pages. `head` adds a rule that changes what a page says about itself to search
   * engines and to the sites it is shared on: its title, its description, whether it is listed,
   * its share picture, the codes that prove who owns the site, and the ids it is measured with.
   * A rule that fails is caught and noted, and the page is drawn without it. `redirect` adds a
   * rule that sends a visitor from an address that has no page to another. `changed` tells the
   * site that pages would now come out differently, so it stops showing the ones it kept.
   */
  readonly pages: { head(rule: PageHeadRule): () => void; redirect(rule: PageRedirectRule): () => void; changed(): Promise<void> };
  /**
   * Answers requests at `/api/cms/plugins/<name><path>`, for the plugin's screens in the editor.
   * Only signed-in people reach it, and only those who hold `requires` (reading content, unless
   * it says otherwise). Whatever the handler returns is sent as JSON.
   */
  readonly routes: { add(method: PluginRouteMethod, path: string, handler: PluginRouteHandler, options?: { readonly requires?: Permission }): void };
  /**
   * The site's other plugins. `read` asks one of another plugin's own `GET` addresses, as
   * `actor` (whoever asked this plugin, or its own `actor`), keeping every rule that address
   * keeps: a plugin builds on what another offers, such as a connection an owner made there,
   * and never sees its secrets. A plugin that is off or missing is answered as not there
   * (`NotFoundError`); `isOn` says so beforehand.
   */
  readonly plugins: {
    read(actor: Actor, plugin: string, path: string, query?: Readonly<Record<string, string>>): Promise<unknown>;
    isOn(plugin: string): Promise<boolean>;
  };
  /**
   * Tools for AI agents, served beside the CMS's own by the site's MCP server (`/api/cms/mcp`),
   * as `<plugin>_<name>`. A tool holds no rule of its own: it calls the services, or the
   * plugin's own code, as the agent's actor. See `PluginToolDef`.
   */
  readonly tools: { add(tool: PluginToolDef): void };
  /**
   * Addresses another service calls, with nobody signed in: a payment provider saying a payment
   * went through, or a visitor coming back from a provider's page. They are served at
   * `/api/cms/plugins/<name>/callbacks<path>`, take `GET` and `POST`, and hand the plugin the
   * body exactly as it came (to check a signature over it), with its limit in force. Anyone can
   * call one, so a handler believes nothing it is sent until it has checked it. It answers with
   * a status only, or sends the visitor on to a path of the site.
   */
  readonly callbacks: { add(method: PluginCallbackMethod, path: string, handler: PluginCallbackHandler): void };
  /**
   * A step after a visitor sends a form: the plugin may answer with where the visitor goes next,
   * such as a payment provider's page. Asked only for a submission that is not suspected, after
   * it is saved, so nothing is lost when the visitor never comes back. The first plugin to
   * answer wins. A step that fails is caught and noted, and the visitor is told the form was sent.
   * Needs `submission:read`, since a step is handed what the visitor sent.
   */
  readonly formSteps: { add(step: PluginFormStep): () => void };
  readonly schema: SchemaService;
  readonly content: ContentService;
  /** The site's forms. Reading one needs no more than reading content. */
  readonly forms: FormService;
  /** What visitors sent. Read with `submission:read`. */
  readonly submissions: SubmissionService;
  /** The CRM: contacts and their notes, read with `contact:read` and changed with `contact:manage`. */
  readonly contacts: ContactService;
  /** Deals belong to their contacts, and keep the permissions for contacts. */
  readonly deals: DealService;
  /** The stages contacts and deals move through. */
  readonly pipeline: PipelineService;
}

export type PluginCallbackMethod = 'GET' | 'POST';

/** A call to one of a plugin's callbacks. Nobody is signed in: check it before believing any of it. */
export interface PluginCallbackRequest {
  readonly method: PluginCallbackMethod;
  /** The parts of the address the path named, such as `provider` for `/:provider`. */
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  /** The headers, by lower-case name. */
  readonly headers: Readonly<Record<string, string>>;
  /** The body exactly as it came, for checking a signature over it. Empty for `GET`. */
  readonly body: Uint8Array;
  /** The address the callback was served at, as the site is configured, such as `https://example.com/api/cms/plugins/payments/callbacks/stripe`. */
  readonly address: string;
  /** The site's own address, such as `https://example.com`. */
  readonly site: string;
}

/**
 * What a callback answers. `status` is sent alone: a provider needs to hear only whether the
 * call was taken. `redirect` sends a visitor on to a path of this site, never elsewhere.
 */
export type PluginCallbackAnswer = { readonly status: number } | { readonly redirect: string };

export type PluginCallbackHandler = (request: PluginCallbackRequest) => PluginCallbackAnswer | Promise<PluginCallbackAnswer>;

/** What a form step is handed. */
export interface PluginFormStepInput {
  readonly form: FormDef;
  readonly submission: Submission;
  /** The site's own address, such as `https://example.com`. */
  readonly site: string;
  /** Where the plugin's callbacks are served, such as `https://example.com/api/cms/plugins/payments/callbacks`: where a provider sends the visitor back to. */
  readonly callbacks: string;
}

/** Answers with where the visitor goes next, an `https` address, or nothing to let the form end as it does. */
export type PluginFormStep = (input: PluginFormStepInput) => Promise<{ readonly next: string } | undefined> | { readonly next: string } | undefined;

export type PluginRouteMethod = 'GET' | 'POST' | 'PUT' | 'DELETE';

/** A request to one of a plugin's own addresses. */
export interface PluginRequest {
  /** The person who asked. Pass it to a service to act as them, with what they may do. */
  readonly actor: Actor;
  /** Whether the person who asked may do this, such as `plugin:manage`, which only an owner may: to show them what they can change. */
  can(permission: Permission): boolean;
  /** The parts of the address the path named, such as `id` for `/items/:id`. */
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  /** What was sent, already read from JSON. Check its shape before using it. */
  readonly body: unknown;
  /** The site's own address, as it is configured, such as `https://example.com`, when the host knows it. */
  readonly site?: string;
  /** Where the plugin's callbacks are served, such as `https://example.com/api/cms/plugins/payments/callbacks`, when the host knows it. */
  readonly callbacks?: string;
}

export type PluginRouteHandler = (request: PluginRequest) => unknown;

/** A plugin failed while answering a request. The person is told that much, and the owner sees the rest under Plugins. */
export class PluginFailedError extends CmsError {
  readonly code = 'plugin_failed';
}

/**
 * `on`: running. `off`: available, and not switched on. `failed`: its setup threw.
 * `unsupported`: written for a plugin surface this CMS does not have. `invalid`: not a plugin, or misnamed.
 */
export type PluginStatus = 'on' | 'off' | 'failed' | 'unsupported' | 'invalid';

/** What a plugin says about one of its settings now, by the field's key. */
export interface PluginSettingNote {
  /** Shown under the field, as text. */
  readonly note?: string;
  /** Not needed now: folded away while it holds nothing. */
  readonly folded?: boolean;
}

/** A plugin's settings: the fields the editor draws, and what is set, by field id as entry data is. */
export interface PluginSettings {
  readonly fields: readonly FieldDef[];
  readonly values: EntryData;
  /** What the plugin says about its settings now, by field key. */
  readonly notes?: Readonly<Record<string, PluginSettingNote>>;
  /** The keys and passwords it asks for, and whether each is saved. */
  readonly secrets: readonly PluginSecretInfo[];
  /** How the settings are grouped, by key. Settings no group names come first. */
  readonly sections?: readonly PluginSettingsSection[];
}

/** Something a running plugin got wrong after it started. */
export interface PluginFault {
  readonly at: Timestamp;
  /** Where it happened, such as `entry.published`. */
  readonly where: string;
  readonly message: string;
}

/** What a running plugin has added on the server. Empty for one that is off. */
export interface PluginAdds {
  /** The kinds of field it brought, by name. */
  readonly fieldTypes: readonly string[];
  /** How many rules it checks before a publish. */
  readonly checks: number;
  /** Whether it changes what pages say about themselves: to search engines, social sites and analytics. */
  readonly pageHead: boolean;
  /** Whether it moves visitors from addresses that have no page. */
  readonly redirects: boolean;
  /** What it listens for, such as `entry.published`. */
  readonly events: readonly string[];
  /** The kinds of work it has that are tried again when they fail. */
  readonly tasks: readonly string[];
}

/** A plugin that adds to the editor, as the editor needs to know it to load its file. */
export interface PluginEditorInfo {
  readonly name: string;
  readonly label: LocalizedText;
}

const NOTHING_ADDED: PluginAdds = { fieldTypes: [], checks: 0, pageHead: false, redirects: false, events: [], tasks: [] };

/** A plugin as the Plugins screen shows it. */
export interface PluginInfo {
  readonly name: string;
  readonly label: LocalizedText;
  readonly description?: LocalizedText;
  readonly version?: string;
  readonly permissions: readonly Permission[];
  readonly status: PluginStatus;
  /** Whether it has settings for an owner to fill in. */
  readonly hasSettings: boolean;
  /** Whether it adds anything to the editor: screens, panels on an entry, controls. */
  readonly hasEditor: boolean;
  /** What it does on the server while it is on, so an owner can see what activating it means. */
  readonly adds: PluginAdds;
  /** Why it is not on, and what to do about it. */
  readonly problem?: string;
  /** How many times it has failed since the site started, and the last time. */
  readonly faults: number;
  readonly lastFault?: PluginFault;
}

export interface PluginHostParts {
  /** The accounts the site is connected to. Without it, a plugin's `accounts` is never connected. */
  readonly accounts?: AccountService;
  readonly fields: Registry<FieldType>;
  readonly events: EventBus;
  readonly checks: PublishChecks;
  readonly pages: PageHeads;
  readonly store: PluginStore;
  readonly ids: IdGenerator;
  readonly schema: SchemaService;
  readonly content: ContentService;
  readonly forms: FormService;
  readonly submissions: SubmissionService;
  readonly contacts: ContactService;
  readonly deals: DealService;
  readonly pipeline: PipelineService;
  readonly access: AccessControl;
  readonly clock: Clock;
  /** The site's secret. What an owner saves under a plugin's `secrets` is sealed with it; without one, none can be saved. */
  readonly secret?: string;
  /** How the site looks a host's name up, where it can. See `PluginContext.net`. */
  readonly lookup?: NameLookup;
  /** The site is a public demo: no host counts as public, so a plugin sends nothing to an address someone typed. */
  readonly demo?: boolean;
  /** Told of every plugin failure, for the server's log. */
  readonly onFault?: (plugin: string, error: unknown) => void;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const segmentsOf = (path: string) => path.split('/').filter(Boolean);
/** A path of this site: one slash first, and nothing that would lead elsewhere. */
const isSitePath = (path: unknown): path is string => typeof path === 'string' && path.length <= 2000 && /^\/(?![/\\])[^\s\\]*$/.test(path);
/** Where a form step may send a visitor: an `https` address of another service, by its name, never a bare number or this machine. */
const isStepAddress = (next: unknown): next is string => {
  if (typeof next !== 'string' || next.length > 2000) return false;
  try {
    const url = new URL(next);
    const host = url.hostname.toLowerCase();
    const isNumber = host.startsWith('[') || /^[\d.]+$/.test(host);
    return url.protocol === 'https:' && url.username === '' && url.password === '' && !isNumber && host.includes('.') && host !== 'localhost' && !host.endsWith('.localhost');
  } catch {
    return false;
  }
};

/** Where the host keeps its own notes about a plugin. A plugin's own keys sit under `data:`, so they can never be one of these. */
const ENABLED = 'enabled';
const SETTINGS = 'settings';
const FIELDS = 'fields';
const SECRET = 'secret:';
const TASK = 'task:';
/** Events a plugin hears before the request is answered, wherever the host could wait: a person's data deleted, so the plugin's copy goes too. */
const HEARD_AT_ONCE: ReadonlySet<string> = new Set(['contact.deleted', 'submission.deleted']);
const OWN = 'data:';
/** Set on the plugin a part moved to, once the move is done. */
const MOVED = 'moved:';
/** How often waiting work is looked for, and how much of it one look takes on. */
const WORK_EVERY_MS = 30_000;
const WORK_AT_ONCE = 5;
const LONGEST_SECRET = 2000;
const LONGEST_TASK_ERROR = 300;

/** A piece of work as it is kept: what an owner sees, and what it carries. */
interface StoredTask extends Omit<PluginTask, 'canRetry'> {
  readonly payload?: unknown;
}

const isTask = (value: unknown): value is StoredTask => isRecord(value) && typeof value['id'] === 'string' && typeof value['kind'] === 'string' && typeof value['status'] === 'string';
const shown = ({ payload, ...task }: StoredTask): PluginTask => ({ ...task, canRetry: task.status === 'failed' && payload !== undefined });
/** How long one running copy of the site may go without asking whether a plugin was switched on or off elsewhere. */
const SYNC_EVERY_MS = 5000;

interface PluginRoute {
  readonly method: PluginRouteMethod;
  readonly segments: readonly string[];
  readonly handler: PluginRouteHandler;
  readonly requires: Permission;
}

interface PluginCallback {
  readonly method: PluginCallbackMethod;
  readonly segments: readonly string[];
  readonly handler: PluginCallbackHandler;
}

/** Everything the host holds about one plugin. `info` is the part that is shown. */
interface Held {
  info: PluginInfo;
  readonly definition?: PluginDefinition;
  /** What undoes each thing the plugin began: a listener, a check. */
  stops: (() => void)[];
  routes: PluginRoute[];
  callbacks: PluginCallback[];
  steps: PluginFormStep[];
  /** Its settings as stored fields. A field keeps its id by key, as a content type's does. */
  fields: FieldDef[];
  /** The field types it has registered, which stay registered while the site runs. */
  readonly registered: Set<string>;
  /** What does each kind of work it defined. */
  readonly runners: Map<string, PluginTaskRunner>;
  /** The tools it gave agents, by their own name. */
  readonly tools: Map<string, PluginToolDef>;
  /** What it says about its settings when they are opened. */
  explain?: (actor: Actor) => Promise<Readonly<Record<string, PluginSettingNote>>>;
}

/**
 * Starts a site's plugins and keeps track of how each is doing. A plugin that cannot start is
 * switched off and the site carries on without it: one bad plugin never takes the editor or the
 * pages down with it.
 *
 * Whether a plugin is on is kept in the database, so an owner switches it in the editor and
 * every running copy of the site follows within a few seconds, with no rebuild.
 */
export class PluginHost {
  readonly #parts: PluginHostParts;
  readonly #plugins = new Map<string, Held>();
  #syncedAt = 0;
  #syncing: Promise<void> | null = null;
  #workedAt = 0;
  #working: Promise<void> | null = null;
  readonly #seal: SecretSeal;
  #moves: readonly PluginMove[] = [];
  #later: Later | undefined;

  constructor(parts: PluginHostParts) {
    this.#parts = parts;
    this.#seal = new SecretSeal(parts.secret, 'velocity-cms plugin secrets');
    parts.accounts?.useWants((provider) => this.accountWants(provider));
  }

  /**
   * How the host lets a plugin's work and what it hears of events go on after a request is
   * answered. A publish, a save or a form sent then answers before the plugins have called the
   * services they call (Google, a CRM, a shop), one after another. Without it they run first.
   */
  useLater(later: Later): void {
    this.#later = later;
  }

  /** `work` after the answer where the host allows it, before it where it does not. */
  #soon(work: () => Promise<void>): Promise<void> {
    return this.#later ? this.#later(work) : work();
  }

  /** What the running plugins need of a service: every scope any of them named, and who they are. */
  accountWants(provider: AccountProvider): AccountWants {
    const scopes = new Set<string>();
    const usedBy: string[] = [];
    for (const held of this.#plugins.values()) {
      if (held.info.status !== 'on') continue;
      const wanted = (held.definition?.accounts ?? []).filter((account) => account.provider === provider);
      if (wanted.length === 0) continue;
      usedBy.push(held.info.label['en'] ?? held.info.name);
      for (const account of wanted) for (const scope of account.scopes) scopes.add(scope);
    }
    return { scopes: [...scopes].sort(), usedBy };
  }

  /**
   * Takes in each plugin, in order, and runs the `setup` of those that are switched on. What it
   * is given comes from the site's own files, so anything may be in it: each is checked before
   * it is trusted with a name.
   */
  async load(plugins: readonly unknown[], options: { readonly moves?: readonly PluginMove[] } = {}): Promise<void> {
    this.#moves = options.moves ?? [];
    const named = new Set(plugins.map((plugin) => (isRecord(plugin) && typeof plugin['name'] === 'string' ? plugin['name'] : undefined)));
    for (const move of this.#moves) {
      if (named.has(move.to)) await this.#move(move);
    }
    for (const [index, plugin] of plugins.entries()) {
      const held = this.#take(plugin, index);
      if (!held?.definition) continue;
      const chosen = await this.#parts.store.get(held.info.name, ENABLED);
      if (typeof chosen === 'boolean' ? chosen : held.definition.enabledByDefault !== false) await this.#run(held);
      else held.info = { ...held.info, status: 'off' };
      await this.#describeSettings(held);
    }
    this.#syncedAt = Date.now();
  }

  /**
   * Does a move once: what an owner saved in `from` for the part is kept in `to`, which starts
   * switched on when something came over and nobody has switched it yet, and `from` forgets it.
   * A move that fails half way is tried again at the next start; nothing is lost, since a value
   * is taken from `from` only after `to` holds it.
   */
  async #move(move: PluginMove): Promise<void> {
    const { store } = this.#parts;
    const done = `${MOVED}${move.from}`;
    try {
      if ((await store.get(move.to, done)) === true) return;
      let isCarried = false;
      for (const [key, as] of Object.entries(move.secrets ?? {})) {
        const sealed = await store.get(move.from, `${SECRET}${key}`);
        if (sealed === undefined) continue;
        if ((await store.get(move.to, `${SECRET}${as}`)) === undefined) await store.set(move.to, `${SECRET}${as}`, sealed);
        await store.remove(move.from, `${SECRET}${key}`);
        isCarried = true;
      }
      for (const key of move.forget ?? []) {
        if (!key.endsWith('*')) await store.remove(move.from, `${OWN}${key}`);
        else for (const [found] of await store.list(move.from, `${OWN}${key.slice(0, -1)}`)) await store.remove(move.from, found);
      }
      if (isCarried && (await store.get(move.to, ENABLED)) === undefined) await store.set(move.to, ENABLED, true);
      await store.set(move.to, done, true);
    } catch (error) {
      this.#parts.onFault?.(move.to, error);
    }
  }

  /** Every plugin the site has, by name, whether or not it is running. Owners only. */
  async list(actor: Actor): Promise<PluginInfo[]> {
    this.#parts.access.require(actor, 'plugin:manage');
    await this.#sync();
    await this.work();
    return [...this.#plugins.values()].map((held) => held.info).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The running plugins that add to the editor, for anyone signed in: the editor loads each one's file. */
  async editors(actor: Actor): Promise<PluginEditorInfo[]> {
    this.#parts.access.require(actor, 'entry:read');
    await this.#sync();
    return [...this.#plugins.values()]
      .filter((held) => held.info.status === 'on' && held.info.hasEditor)
      .map((held) => ({ name: held.info.name, label: held.info.label }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** The text of a running plugin's editor file, or `null` when there is none to serve. */
  async editorFile(name: string): Promise<string | null> {
    await this.#sync();
    const held = this.#plugins.get(name);
    return held?.info.status === 'on' && held.info.hasEditor ? (held.definition?.editor ?? null) : null;
  }

  /** Switches a plugin on or off, for every running copy of the site. Owners only. */
  async setEnabled(actor: Actor, name: string, enabled: boolean): Promise<PluginInfo> {
    this.#parts.access.require(actor, 'plugin:manage');
    const held = this.#held(name);
    if (!held.definition) throw new ConflictError(held.info.problem ?? `The plugin "${name}" cannot be switched on.`);
    await this.#parts.store.set(name, ENABLED, enabled);
    await this.#apply(held, enabled);
    await this.#parts.events.emit('plugin.changed', { plugin: name, actor });
    return held.info;
  }

  /** A plugin's settings, to fill in. Owners only. */
  async settings(actor: Actor, name: string): Promise<PluginSettings> {
    this.#parts.access.require(actor, 'plugin:manage');
    const held = this.#held(name);
    const notes = await this.#notesOf(actor, held);
    return { fields: liveFields(held.fields), values: await this.#stored(name), secrets: await this.#secrets(held), ...(notes && { notes }), ...this.#sectionsOf(held) };
  }

  /** What a running plugin says about its settings now, kept to text of a sensible length. A fault is counted and leaves none. */
  async #notesOf(actor: Actor, held: Held): Promise<Record<string, PluginSettingNote> | undefined> {
    if (held.info.status !== 'on' || !held.explain) return undefined;
    try {
      const said = await held.explain(actor);
      const keys = new Set(held.fields.map((field) => field.key));
      const notes: Record<string, PluginSettingNote> = {};
      for (const [key, value] of Object.entries(isRecord(said) ? said : {})) {
        if (!keys.has(key) || !isRecord(value)) continue;
        const note = typeof value['note'] === 'string' ? value['note'].trim().slice(0, 500) : '';
        notes[key] = { ...(note !== '' && { note }), ...(value['folded'] === true && { folded: true }) };
      }
      return notes;
    } catch (error) {
      this.#fault(held.info.name, 'settings', error);
      return undefined;
    }
  }

  /**
   * Saves one of a plugin's secrets, or with `null` takes it away. It is sealed with the site's
   * secret before it is kept, and nothing ever sends it back. Owners only.
   */
  async setSecret(actor: Actor, name: string, key: string, value: string | null): Promise<PluginSettings> {
    this.#parts.access.require(actor, 'plugin:manage');
    this.#parts.access.requireReal(actor, "a plugin's keys and passwords");
    const held = this.#held(name);
    if (!(held.definition?.secrets ?? []).some((secret) => secret.key === key)) throw new NotFoundError('Plugin secret', `${name}/${key}`);
    if (value === null) await this.#parts.store.remove(name, `${SECRET}${key}`);
    else {
      const text = value.trim();
      if (text === '' || text.length > LONGEST_SECRET) {
        throw new ValidationError(`"${key}" cannot be saved: ${text === '' ? 'it is empty. Paste the key or password, or remove the one that is saved.' : `it is longer than ${LONGEST_SECRET} characters.`}`, [{ path: [key], message: text === '' ? 'Fill this in.' : 'This is too long.' }]);
      }
      await this.#parts.store.set(name, `${SECRET}${key}`, await this.#seal.seal(text));
    }
    await this.#parts.events.emit('plugin.changed', { plugin: name, actor });
    return this.settings(actor, name);
  }

  /** A plugin's work, newest first: what waits, what was done and what was given up on. Owners only. */
  async tasks(actor: Actor, name: string): Promise<PluginTask[]> {
    this.#parts.access.require(actor, 'plugin:manage');
    const held = this.#held(name);
    await this.work();
    return (await this.#tasksOf(held.info.name)).reverse().map(shown);
  }

  /** Has a piece of work that was given up on tried again, now. Owners only. */
  async retryTask(actor: Actor, name: string, id: string): Promise<PluginTask> {
    this.#parts.access.require(actor, 'plugin:manage');
    const held = this.#held(name);
    const task = await this.#parts.store.get(name, `${TASK}${id}`);
    if (!isTask(task)) throw new NotFoundError('Plugin task', id);
    if (task.status !== 'failed' || task.payload === undefined) throw new ConflictError('Only work that was given up on, and whose content is still kept, can be tried again.');
    if (held.info.status !== 'on') throw new ConflictError(`The plugin "${name}" is switched off. Activate it, then try again.`);
    const { finishedAt: _gone, ...rest } = task;
    return shown(await this.#attempt(held, { ...rest, status: 'waiting', attempts: 0 }));
  }

  /**
   * Tries the work that is due, for every running plugin. It is called wherever plugins are used,
   * at most every half minute; a host with a clock of its own (a scheduled job) may call it too,
   * with `now` to look whenever it asks.
   */
  async work(options: { readonly now?: boolean } = {}): Promise<void> {
    if (options.now !== true && Date.now() - this.#workedAt < WORK_EVERY_MS) return;
    this.#working ??= (async () => {
      try {
        const now = this.#parts.clock.now();
        for (const held of this.#plugins.values()) {
          if (held.info.status !== 'on' || held.runners.size === 0) continue;
          const tasks = await this.#tasksOf(held.info.name);
          for (const task of tasks.filter((candidate) => candidate.status === 'waiting' && (candidate.nextAt ?? '') <= now).slice(0, WORK_AT_ONCE)) await this.#attempt(held, task);
          await this.#tidy(held.info.name, tasks, now);
        }
      } catch (error) {
        // Work that could not be looked for is looked for again next time.
        this.#parts.onFault?.('tasks', error);
      } finally {
        this.#workedAt = Date.now();
        this.#working = null;
      }
    })();
    await this.#working;
  }

  /** Saves a plugin's settings, checked as an entry's fields are when it is published. Owners only. */
  async saveSettings(actor: Actor, name: string, values: unknown): Promise<PluginSettings> {
    this.#parts.access.require(actor, 'plugin:manage');
    const held = this.#held(name);
    let checked: EntryData;
    try {
      checked = validateData(liveFields(held.fields), values, { fields: this.#parts.fields, mode: 'publish' });
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      // The same problems, in words about settings: `validateData` speaks of an entry.
      throw new ValidationError(`These settings cannot be saved yet: ${error.issues[0]?.message ?? 'something is not filled in correctly.'}`, error.issues.map((issue) => (issue.message === 'Fill this in before publishing.' ? { ...issue, message: 'Fill this in.' } : issue)));
    }
    await this.#parts.store.set(name, SETTINGS, checked);
    await this.#parts.events.emit('plugin.changed', { plugin: name, actor });
    return { fields: liveFields(held.fields), values: checked, secrets: await this.#secrets(held), ...this.#sectionsOf(held) };
  }

  /**
   * Hands a request to one of a plugin's own addresses, as the person who asked. A plugin that
   * is off has no addresses. A refusal the plugin raises on purpose (a `CmsError`) keeps its
   * words; anything else it throws is the plugin's fault, noted, and answered without detail.
   */
  async call(actor: Actor, name: string, method: string, path: string, input: { readonly query: Readonly<Record<string, string>>; readonly body: unknown; readonly site?: string; readonly callbacks?: string }): Promise<unknown> {
    await this.#sync();
    const held = this.#plugins.get(name);
    if (!held || held.info.status !== 'on') throw new NotFoundError('Plugin', name);
    const segments = segmentsOf(path);
    for (const route of held.routes) {
      if (route.method !== method) continue;
      const params = capture(route.segments, segments);
      if (!params) continue;
      this.#parts.access.require(actor, route.requires);
      try {
        return await route.handler({ actor, can: (permission) => this.#parts.access.can(actor, permission), params, query: input.query, body: input.body, ...(input.site !== undefined && { site: input.site }), ...(input.callbacks !== undefined && { callbacks: input.callbacks }) });
      } catch (error) {
        if (error instanceof CmsError) throw error;
        this.#fault(name, `${method} ${path}`, error);
        throw new PluginFailedError(`The plugin "${name}" could not answer. An owner can see what went wrong under Plugins.`);
      }
    }
    throw new NotFoundError('Plugin address', `${method} /${name}/${segments.join('/')}`);
  }

  /**
   * Hands a call from outside to one of a plugin's callbacks. Nobody is signed in, so the plugin
   * checks what it is sent. A plugin that is off, or an address it did not add, is not there. A
   * fault is noted and answered as a 500 with nothing about the inside, so the caller tries again.
   */
  async callback(name: string, method: string, path: string, input: { readonly query: Readonly<Record<string, string>>; readonly headers: Readonly<Record<string, string>>; readonly body: Uint8Array; readonly address: string; readonly site: string }): Promise<{ readonly status: number } | { readonly redirect: string }> {
    await this.#sync();
    const segments = segmentsOf(path);
    // An address given out before a part moved to another plugin is answered by that plugin.
    for (const move of this.#moves) {
      const now = move.from === name ? move.callbacks?.[`/${segments.join('/')}`] : undefined;
      if (now !== undefined) return this.callback(move.to, method, now, input);
    }
    const held = this.#plugins.get(name);
    if (!held || held.info.status !== 'on') throw new NotFoundError('Plugin', name);
    for (const callback of held.callbacks) {
      if (callback.method !== method) continue;
      const params = capture(callback.segments, segments);
      if (!params) continue;
      try {
        const answer = await callback.handler({ method: callback.method, params, ...input });
        if (isRecord(answer) && 'redirect' in answer) {
          if (isSitePath(answer.redirect)) return { redirect: answer.redirect };
          throw new Error(`a callback may send a visitor only to a path of this site, and "${String(answer.redirect).slice(0, 80)}" is not one.`);
        }
        if (isRecord(answer) && typeof answer.status === 'number' && Number.isInteger(answer.status) && answer.status >= 200 && answer.status <= 599) return { status: answer.status };
        throw new Error('a callback answers with a status between 200 and 599, or a path to send the visitor to.');
      } catch (error) {
        this.#fault(name, `callback ${method} ${path}`, error);
        return { status: 500 };
      }
    }
    throw new NotFoundError('Plugin address', `${method} /${name}/callbacks/${segments.join('/')}`);
  }

  /**
   * Asks the running plugins whether a visitor who just sent a form goes somewhere next. Only a
   * submission that is not suspected is offered. The first `https` address a plugin answers with
   * wins; a step that fails, or answers with anything else, is noted and passed over.
   */
  async nextAfter(form: FormDef, submission: Submission, site: string, apiPath = '/api/cms'): Promise<string | undefined> {
    if (submission.status === 'spam') return undefined;
    await this.#sync();
    for (const held of this.#plugins.values()) {
      if (held.info.status !== 'on') continue;
      for (const step of held.steps) {
        try {
          const answer = await step({ form, submission, site, callbacks: `${site}${apiPath}/plugins/${held.info.name}/callbacks` });
          if (answer === undefined) continue;
          if (isRecord(answer) && isStepAddress(answer.next)) return answer.next;
          throw new Error('a form step answers with an https address to send the visitor to, or nothing.');
        } catch (error) {
          this.#fault(held.info.name, `step after the form "${form.key}"`, error);
        }
      }
    }
    return undefined;
  }

  /** The tools of every running plugin that `actor` may call, for the MCP server to list. */
  async tools(actor: Actor): Promise<PluginToolInfo[]> {
    await this.#sync();
    const listed: PluginToolInfo[] = [];
    for (const held of this.#plugins.values()) {
      if (held.info.status !== 'on') continue;
      for (const tool of held.tools.values()) {
        if (!this.#parts.access.can(actor, tool.requires ?? 'entry:read')) continue;
        listed.push({ name: toolName(held.info.name, tool.name), plugin: held.info.name, title: tool.title, description: tool.description, inputSchema: inputSchemaOf(tool), readOnly: tool.readOnly === true });
      }
    }
    return listed.sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Calls a running plugin's tool by the name it is listed under, as `actor`. What is sent is
   * checked against the tool's `input` first. `null` when no running plugin has a tool of that
   * name. A refusal the plugin raises on purpose keeps its words; anything else is its fault.
   */
  async callTool(actor: Actor, listedName: string, args: unknown): Promise<{ readonly result: unknown } | null> {
    await this.#sync();
    for (const held of this.#plugins.values()) {
      if (held.info.status !== 'on') continue;
      for (const tool of held.tools.values()) {
        if (toolName(held.info.name, tool.name) !== listedName) continue;
        this.#parts.access.require(actor, tool.requires ?? 'entry:read');
        const input = checkedInput(tool, args);
        try {
          return { result: await tool.run(input, { actor, can: (permission) => this.#parts.access.can(actor, permission) }) };
        } catch (error) {
          if (error instanceof CmsError) throw error;
          this.#fault(held.info.name, `tool ${tool.name}`, error);
          throw new PluginFailedError(`The plugin "${held.info.name}" could not answer. An owner can see what went wrong under Plugins.`);
        }
      }
    }
    return null;
  }

  /** A plugin's work as it is kept, oldest first. */
  async #tasksOf(name: string): Promise<StoredTask[]> {
    return (await this.#parts.store.list(name, TASK)).map(([, value]) => value).filter(isTask);
  }

  /** Tries one piece of work, and keeps how it went. */
  async #attempt(held: Held, task: StoredTask): Promise<StoredTask> {
    const { name } = held.info;
    const attempts = task.attempts + 1;
    const { nextAt: _was, lastError: _before, ...rest } = task;
    let next: StoredTask;
    try {
      const run = held.runners.get(task.kind);
      if (!run) throw new Error(`The plugin no longer does "${task.kind}".`);
      await run(task.payload, { id: task.id, attempt: attempts });
      // Done: what it carried is not kept a moment longer.
      const { payload: _sent, ...done } = rest;
      next = { ...done, status: 'done', attempts, finishedAt: this.#parts.clock.now() };
    } catch (error) {
      const lastError = messageOf(error).slice(0, LONGEST_TASK_ERROR);
      const wait = TASK_RETRY_AFTER_MS[attempts - 1];
      if (wait === undefined) {
        next = { ...rest, status: 'failed', attempts, lastError, finishedAt: this.#parts.clock.now() };
        this.#fault(name, `task ${task.kind}`, error);
      } else {
        next = { ...rest, status: 'waiting', attempts, lastError, nextAt: new Date(Date.parse(this.#parts.clock.now()) + wait).toISOString() };
      }
    }
    await this.#parts.store.set(name, `${TASK}${task.id}`, next);
    return next;
  }

  /** Forgets finished work beyond what the history shows, and what failed work carried once it is too old to try again. */
  async #tidy(name: string, tasks: readonly StoredTask[], now: Timestamp): Promise<void> {
    const finished = tasks.filter((task) => task.status !== 'waiting');
    for (const task of finished.slice(0, Math.max(0, finished.length - TASK_HISTORY))) await this.#parts.store.remove(name, `${TASK}${task.id}`);
    const before = new Date(Date.parse(now) - TASK_KEPT_MS).toISOString();
    for (const task of finished.slice(-TASK_HISTORY)) {
      if (task.status !== 'failed' || task.payload === undefined || (task.finishedAt ?? now) > before) continue;
      const { payload: _old, ...kept } = task;
      await this.#parts.store.set(name, `${TASK}${task.id}`, kept);
    }
  }

  /** The groups the plugin described, each holding only settings it has. */
  #sectionsOf(held: Held): { sections?: readonly PluginSettingsSection[] } {
    const keys = new Set(liveFields(held.fields).map((field) => field.key));
    const sections = (held.definition?.settingsSections ?? []).map((section) => ({ ...section, fields: section.fields.filter((key) => keys.has(key)) }));
    return sections.length > 0 ? { sections } : {};
  }

  async #secrets(held: Held): Promise<PluginSecretInfo[]> {
    const saved = new Set((await this.#parts.store.list(held.info.name, SECRET)).map(([key]) => key.slice(SECRET.length)));
    return (held.definition?.secrets ?? []).map((secret) => ({ ...secret, isSet: saved.has(secret.key) }));
  }

  #held(name: string): Held {
    const held = this.#plugins.get(name);
    if (!held) throw new NotFoundError('Plugin', name);
    return held;
  }

  async #stored(name: string): Promise<EntryData> {
    const stored = await this.#parts.store.get(name, SETTINGS);
    return isRecord(stored) ? stored : {};
  }

  /** Checks what was handed over and gives it a row, runnable or not. */
  #take(plugin: unknown, index: number): Held | null {
    const given = isRecord(plugin) ? plugin : {};
    const name = typeof given['name'] === 'string' && NAME.test(given['name']) ? given['name'] : null;
    // Something without a usable name still gets a row, so the owner sees that it was left out.
    const fallback = `plugin-${index + 1}`;
    const label = isRecord(given['label']) ? (given['label'] as LocalizedText) : { en: name ?? fallback };
    const refuse = (status: PluginStatus, problem: string, as = name ?? fallback) => {
      this.#plugins.set(as, { info: { name: as, label, permissions: [], status, hasSettings: false, hasEditor: false, adds: NOTHING_ADDED, problem, faults: 0 }, stops: [], routes: [], callbacks: [], steps: [], fields: [], registered: new Set(), runners: new Map(), tools: new Map() });
      this.#parts.onFault?.(as, new Error(problem));
      return null;
    };

    if (name === null) {
      return refuse('invalid', 'This is not a plugin with a usable name. Its file must export `definePlugin({ name, apiVersion, label, setup })` as its default, and the name may hold lower-case letters, digits and dashes.');
    }
    if (this.#plugins.has(name)) {
      return refuse('invalid', `Another plugin is already called "${name}". Remove one of them from the site's \`plugins\`.`, `${name}-${index + 1}`);
    }
    if (typeof given['setup'] !== 'function') {
      return refuse('invalid', `The plugin "${name}" has no \`setup\` function. Write it with \`definePlugin\`.`);
    }
    if (given['apiVersion'] !== PLUGIN_API_VERSION) {
      return refuse(
        'unsupported',
        `The plugin "${name}" was written for plugin API version ${String(given['apiVersion'])}, and this CMS offers version ${PLUGIN_API_VERSION}. Install a version of the plugin made for it.`,
      );
    }
    const definition = plugin as PluginDefinition;
    const accounts: unknown = given['accounts'] ?? [];
    if (!Array.isArray(accounts) || accounts.some((account) => !isRecord(account) || !isAccountProvider(account['provider']) || !Array.isArray(account['scopes']) || account['scopes'].some((scope) => typeof scope !== 'string' || !/^[\w.:/-]{1,200}$/.test(scope)))) {
      return refuse('invalid', `The plugin "${name}" names its accounts in a shape this CMS does not take. Each is \`{ provider, scopes }\`, and the provider one of: ${Object.keys(ACCOUNT_PROVIDERS).join(', ')}.`);
    }
    const asked = definition.permissions ?? [];
    const refused = asked.filter((permission) => !PLUGIN_PERMISSIONS.includes(permission));
    if (refused.length > 0) {
      return refuse('invalid', `The plugin "${name}" asks for ${refused.map((permission) => `"${permission}"`).join(', ')}, which no plugin may have. A plugin may ask for: ${PLUGIN_PERMISSIONS.join(', ')}.`);
    }

    const held: Held = {
      info: {
        name,
        label,
        ...(definition.description !== undefined && { description: definition.description }),
        ...(definition.version !== undefined && { version: definition.version }),
        permissions: [...asked],
        status: 'off',
        hasSettings: false,
        hasEditor: typeof definition.editor === 'string' && definition.editor.length > 0,
        adds: NOTHING_ADDED,
        faults: 0,
      },
      definition,
      stops: [],
      routes: [],
      callbacks: [],
      steps: [],
      fields: [],
      registered: new Set(),
      runners: new Map(),
      tools: new Map(),
    };
    this.#plugins.set(name, held);
    return held;
  }

  /** Runs a plugin's `setup`. One that throws is left switched off, with the reason. */
  async #run(held: Held): Promise<void> {
    const { definition } = held;
    if (!definition) return;
    const { problem: _before, ...info } = held.info;
    held.info = { ...info, status: 'on', adds: { ...NOTHING_ADDED, fieldTypes: [...held.registered] } };
    try {
      await definition.setup(this.#context(held, definition.permissions ?? []));
    } catch (error) {
      this.#stop(held);
      held.info = { ...held.info, status: 'failed', problem: `The plugin "${held.info.name}" could not start, so it is switched off: ${messageOf(error)}` };
      this.#parts.onFault?.(held.info.name, error);
    }
  }

  /** Undoes what a plugin began to listen to, check and answer. A field type it registered stays, so content that uses it keeps working. */
  #stop(held: Held): void {
    for (const stop of held.stops) stop();
    held.stops = [];
    held.routes = [];
    held.callbacks = [];
    held.steps = [];
    held.runners.clear();
    held.tools.clear();
    held.info = { ...held.info, adds: NOTHING_ADDED };
  }

  /** Makes this running copy match what the owner chose. */
  async #apply(held: Held, enabled: boolean): Promise<void> {
    if (enabled && held.info.status !== 'on') {
      await this.#run(held);
      await this.#describeSettings(held);
    } else if (!enabled && held.info.status !== 'off') {
      this.#stop(held);
      const { problem: _gone, ...info } = held.info;
      held.info = { ...info, status: 'off' };
    }
  }

  /**
   * Another running copy of the site may have switched a plugin since this one last looked.
   * Asked at most every few seconds, and only where a plugin is about to be used or shown.
   */
  async #sync(): Promise<void> {
    if (Date.now() - this.#syncedAt < SYNC_EVERY_MS) return;
    this.#syncing ??= (async () => {
      try {
        for (const held of this.#plugins.values()) {
          if (!held.definition) continue;
          const chosen = await this.#parts.store.get(held.info.name, ENABLED);
          const enabled = typeof chosen === 'boolean' ? chosen : held.definition.enabledByDefault !== false;
          // One that failed to start is not tried again on every look: an owner switches it on again.
          if (enabled ? held.info.status === 'off' : held.info.status !== 'off') await this.#apply(held, enabled);
        }
      } finally {
        this.#syncedAt = Date.now();
        this.#syncing = null;
      }
    })();
    await this.#syncing;
  }

  /** Stores the plugin's settings as fields. A setting keeps its id by key, so a renamed label or a new setting loses nothing. */
  async #describeSettings(held: Held): Promise<void> {
    const described = held.definition?.settings ?? [];
    const { name } = held.info;
    try {
      const stored = await this.#parts.store.get(name, FIELDS);
      const previous = Array.isArray(stored) ? (stored as FieldDef[]) : [];
      const keys = new Set(described.map((field) => field.key));
      const fields = defineFields(described, previous, { fields: this.#parts.fields, ids: this.#parts.ids, now: this.#parts.clock.now() }).filter((field) => keys.has(field.key));
      if (JSON.stringify(fields) !== JSON.stringify(previous)) await this.#parts.store.set(name, FIELDS, fields);
      held.fields = fields;
    } catch (error) {
      held.fields = [];
      this.#fault(name, 'settings', error);
    }
    held.info = { ...held.info, hasSettings: liveFields(held.fields).length > 0 || (held.definition?.secrets ?? []).length > 0 };
  }

  #context(held: Held, permissions: readonly Permission[]): PluginContext {
    const { fields, events, checks, pages, store, schema, content, clock, ids } = this.#parts;
    const { name } = held.info;
    /** Whether the plugin named a service in its `accounts`. */
    const declared = (provider: AccountProvider) => (held.definition?.accounts ?? []).some((account) => account.provider === provider);
    /** Whether the plugin still runs here, asked just before it is used. */
    const isOn = async () => {
      await this.#sync();
      return held.info.status === 'on';
    };
    return {
      name,
      // The role grants nothing by itself here: a plugin holds exactly what it declared.
      actor: { kind: 'plugin', id: name, role: 'author', permissions },
      fields: {
        register: (type) => {
          // Switched on a second time, the type it registered the first time is already there.
          if (held.registered.has(type.type)) return;
          fields.register(type);
          held.registered.add(type.type);
          held.info = { ...held.info, adds: { ...held.info.adds, fieldTypes: [...held.registered] } };
        },
      },
      events: {
        on: (event, listener) => {
          const needed = EVENT_NEEDS[event];
          if (needed !== undefined && !permissions.includes(needed)) {
            throw new ForbiddenError(`The plugin "${name}" listens for "${event}", which carries personal data. Declare "${needed}" in its permissions.`);
          }
          const hear = async (payload: Parameters<typeof listener>[0]) => {
            try {
              if (await isOn()) await listener(payload);
            } catch (error) {
              this.#fault(name, event, error);
            }
          };
          // What a plugin keeps of a person is forgotten before "deleted" is answered, not after.
          const stop = events.on(event, (payload) => (HEARD_AT_ONCE.has(event) ? hear(payload) : this.#soon(() => hear(payload))));
          held.stops.push(stop);
          if (!held.info.adds.events.includes(event)) held.info = { ...held.info, adds: { ...held.info.adds, events: [...held.info.adds.events, event] } };
          return stop;
        },
      },
      checks: {
        add: (when, check) => {
          const stop = checks.add(async (input) => {
            try {
              return (await isOn()) ? await check(input) : [];
            } catch (error) {
              this.#fault(name, `check before ${when}`, error);
              return [];
            }
          });
          held.stops.push(stop);
          held.info = { ...held.info, adds: { ...held.info.adds, checks: held.info.adds.checks + 1 } };
          return stop;
        },
      },
      settings: {
        get: async () => toPublicData(liveFields(held.fields), await this.#stored(name), { fields, mode: 'publish' }),
        explain: (explain) => {
          held.explain = explain;
          held.stops.push(() => {
            if (held.explain === explain) delete held.explain;
          });
        },
      },
      store: {
        get: (key) => store.get(name, `${OWN}${key}`),
        set: (key, value) => store.set(name, `${OWN}${key}`, value),
        remove: (key) => store.remove(name, `${OWN}${key}`),
        list: async (prefix) => Object.fromEntries((await store.list(name, `${OWN}${prefix}`)).map(([key, value]) => [key.slice(OWN.length), value])),
      },
      secrets: {
        get: async (key) => this.#seal.open(await store.get(name, `${SECRET}${key}`)),
        set: async (key, value) => {
          // A public demo keeps no key a visitor handed a plugin, such as their own Google client.
          if (this.#parts.demo) throw new DemoRefusedError(`keys and passwords for "${name}"`);
          if (value === '' || value.length > LONGEST_SECRET) throw new ValidationError(`The plugin "${name}" cannot keep "${key}": ${value === '' ? 'it is empty' : `it is longer than ${LONGEST_SECRET} characters`}.`, [{ path: [key], message: value === '' ? 'Fill this in.' : 'This is too long.' }]);
          await store.set(name, `${SECRET}${key}`, await this.#seal.seal(value));
        },
        remove: (key) => store.remove(name, `${SECRET}${key}`),
      },
      accounts: {
        isConnected: async (provider) => (declared(provider) && this.#parts.accounts !== undefined ? this.#parts.accounts.isConnected(provider) : false),
        request: async (provider, request) => {
          if (!declared(provider)) throw new ForbiddenError(`The plugin "${name}" did not name ${isAccountProvider(provider) ? ACCOUNT_PROVIDERS[provider] : String(provider)} in its \`accounts\`, so it cannot use that connection.`);
          if (!this.#parts.accounts) throw new ConflictError(`${ACCOUNT_PROVIDERS[provider]} is not connected. An owner connects it under Settings, Connected accounts.`);
          return this.#parts.accounts.request(provider, request);
        },
        onConnected: (provider, listener) => {
          if (!declared(provider)) throw new ForbiddenError(`The plugin "${name}" did not name ${isAccountProvider(provider) ? ACCOUNT_PROVIDERS[provider] : String(provider)} in its \`accounts\`, so it cannot hear of that connection.`);
          const stop = events.on('account.changed', async (payload) => {
            if (payload.provider !== provider || !payload.connected) return;
            try {
              if (await isOn()) await listener();
            } catch (error) {
              this.#fault(name, `connected to ${ACCOUNT_PROVIDERS[provider]}`, error);
            }
          });
          held.stops.push(stop);
          return stop;
        },
      },
      net: {
        isPublic: async (host) => {
          const { lookup, demo } = this.#parts;
          if (demo) return false;
          if (!lookup) return true;
          try {
            const addresses = await lookup(host);
            return addresses.length > 0 && !addresses.some(isPrivateAddress);
          } catch {
            return false;
          }
        },
      },
      tasks: {
        define: (kind, run) => {
          held.runners.set(kind, run);
          if (!held.info.adds.tasks.includes(kind)) held.info = { ...held.info, adds: { ...held.info.adds, tasks: [...held.info.adds.tasks, kind] } };
        },
        add: async (kind, payload, options) => {
          if (!held.runners.has(kind)) throw new ConflictError(`The plugin "${name}" has not defined the work "${kind}". Call \`tasks.define\` in setup first.`);
          const now = clock.now();
          // Ids sort by when the work was asked for, so the history reads in order.
          const id = `${now.replace(/\D/g, '')}-${ids.next()}`;
          const task: StoredTask = { id, kind, ...(options?.label !== undefined && { label: options.label.slice(0, 200) }), status: 'waiting', attempts: 0, createdAt: now, nextAt: now, payload };
          if (this.#later) {
            // Kept before the answer, so it is not lost if what runs after it is cut short: then the
            // next look for work, a minute on, tries it. Until then it is left to the try just below.
            await this.#parts.store.set(name, `${TASK}${id}`, { ...task, nextAt: new Date(Date.parse(now) + (TASK_RETRY_AFTER_MS[0] ?? 60_000)).toISOString() });
          }
          await this.#soon(async () => {
            await this.#attempt(held, task);
            await this.work();
          });
        },
      },
      pages: {
        head: (rule) => {
          const stop = pages.add(async (page, head) => {
            try {
              return (await isOn()) ? await rule(page, head) : undefined;
            } catch (error) {
              this.#fault(name, 'page head', error);
              return undefined;
            }
          });
          held.stops.push(stop);
          held.info = { ...held.info, adds: { ...held.info.adds, pageHead: true } };
          return stop;
        },
        redirect: (rule) => {
          const stop = pages.addRedirect(async (path) => {
            try {
              return (await isOn()) ? await rule(path) : undefined;
            } catch (error) {
              this.#fault(name, 'redirect', error);
              return undefined;
            }
          });
          held.stops.push(stop);
          held.info = { ...held.info, adds: { ...held.info.adds, redirects: true } };
          return stop;
        },
        changed: () => events.emit('pages.changed', { plugin: name }),
      },
      routes: {
        add: (method, path, handler, options) => void held.routes.push({ method, segments: segmentsOf(path), handler, requires: options?.requires ?? 'entry:read' }),
      },
      callbacks: {
        add: (method, path, handler) => {
          if (method !== 'GET' && method !== 'POST') throw new ValidationError(`The plugin "${name}" cannot add a callback for ${String(method)}: callbacks take GET and POST.`, [{ path: ['callbacks', String(path)], message: 'Use GET or POST.' }]);
          held.callbacks.push({ method, segments: segmentsOf(path), handler });
        },
      },
      formSteps: {
        add: (step) => {
          if (!permissions.includes('submission:read')) throw new ForbiddenError(`The plugin "${name}" adds a step after a form is sent, which is handed what the visitor sent. Declare "submission:read" in its permissions.`);
          held.steps.push(step);
          const stop = () => {
            held.steps = held.steps.filter((known) => known !== step);
          };
          held.stops.push(stop);
          return stop;
        },
      },
      plugins: {
        read: (actor, plugin, path, query = {}) => this.call(actor, plugin, 'GET', path, { query, body: undefined }),
        isOn: async (plugin) => {
          await this.#sync();
          return this.#plugins.get(plugin)?.info.status === 'on';
        },
      },
      tools: {
        add: (tool) => {
          const problem = toolProblem(tool);
          if (problem !== null) throw new ValidationError(`The plugin "${name}" cannot add the tool "${String(tool.name)}": ${problem}`, [{ path: ['tools', String(tool.name)], message: problem }]);
          held.tools.set(tool.name, tool);
        },
      },
      schema,
      content,
      forms: this.#parts.forms,
      submissions: this.#parts.submissions,
      contacts: this.#parts.contacts,
      deals: this.#parts.deals,
      pipeline: this.#parts.pipeline,
    };
  }

  #fault(name: string, where: string, error: unknown): void {
    const held = this.#plugins.get(name);
    if (!held) return;
    held.info = { ...held.info, faults: held.info.faults + 1, lastFault: { at: this.#parts.clock.now(), where, message: messageOf(error) } };
    this.#parts.onFault?.(name, error);
  }
}

/** The named parts of an address when it fits a route's pattern, or `null` when it does not. */
function capture(pattern: readonly string[], segments: readonly string[]): Record<string, string> | null {
  if (pattern.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (const [index, expected] of pattern.entries()) {
    const actual = segments[index] ?? '';
    if (expected.startsWith(':')) params[expected.slice(1)] = actual;
    else if (expected !== actual) return null;
  }
  return params;
}

const TOOL_NAME = /^[a-z][a-z0-9_]{0,47}$/;
const LONGEST_TOOL_TEXT = 2000;

/** The name a plugin's tool is listed under: the plugin's name first, so no two plugins' tools meet. */
const toolName = (plugin: string, tool: string) => `${plugin.replace(/-/g, '_')}_${tool}`;

/** What is wrong with a tool a plugin describes, or `null`. */
function toolProblem(tool: PluginToolDef): string | null {
  if (!isRecord(tool) || typeof tool.name !== 'string' || !TOOL_NAME.test(tool.name)) return 'its name may hold lower-case letters, digits and underscores, starting with a letter.';
  if (typeof tool.title !== 'string' || tool.title.trim() === '') return 'it needs a title.';
  if (typeof tool.description !== 'string' || tool.description.trim() === '') return 'it needs a description that says what it does.';
  if (typeof tool.run !== 'function') return 'it has no `run` function.';
  return paramsProblem(tool.input ?? {}, true);
}

function paramsProblem(params: Readonly<Record<string, PluginToolParam>>, listsAllowed: boolean): string | null {
  for (const [key, param] of Object.entries(params)) {
    if (!/^[a-z][a-zA-Z0-9_]{0,39}$/.test(key)) return `the value "${key}" needs a name of letters, digits and underscores.`;
    if (!isRecord(param) || !['string', 'number', 'boolean', ...(listsAllowed ? ['list'] : [])].includes(param.type)) return `the value "${key}" must be a string, a number or a boolean${listsAllowed ? ', or a list of them' : ''}.`;
    if (typeof param.description !== 'string' || param.description.trim() === '') return `the value "${key}" needs a description.`;
    if (param.type === 'list') {
      if (!isRecord(param.items) || Object.keys(param.items).length === 0) return `the list "${key}" needs the values each of its objects holds, in \`items\`.`;
      const inner = paramsProblem(param.items, false);
      if (inner !== null) return `in the list "${key}", ${inner}`;
    }
  }
  return null;
}

/** A tool's input as JSON Schema, for an agent. */
function inputSchemaOf(tool: PluginToolDef): Record<string, unknown> {
  return objectSchemaOf(tool.input ?? {});
}

function objectSchemaOf(input: Readonly<Record<string, PluginToolParam>>): Record<string, unknown> {
  const params = Object.entries(input);
  const properties = Object.fromEntries(
    params.map(([key, param]) => [
      key,
      param.type === 'list'
        ? { type: 'array', description: param.description, items: objectSchemaOf(param.items ?? {}), ...(param.maxItems !== undefined && { maxItems: param.maxItems }) }
        : {
            type: param.type,
            description: param.description,
            ...(param.choices !== undefined && { enum: [...param.choices] }),
            ...(param.min !== undefined && { minimum: param.min }),
            ...(param.max !== undefined && { maximum: param.max }),
            ...(param.maxLength !== undefined && { maxLength: param.maxLength }),
          },
    ]),
  );
  const required = params.filter(([, param]) => param.required === true).map(([key]) => key);
  return { type: 'object', properties, ...(required.length > 0 && { required }), additionalProperties: false };
}

/** What an agent sent, checked against what the tool takes. Anything else is refused by name. */
function checkedInput(tool: PluginToolDef, args: unknown): Record<string, unknown> {
  const given = args === undefined || args === null ? {} : args;
  if (!isRecord(given) || Array.isArray(given)) throw new ValidationError(`${tool.name} takes an object of named values.`, [{ path: [], message: 'Send an object.' }]);
  const issues: { path: (string | number)[]; message: string }[] = [];
  const input = checkedObject(tool.name, tool.input ?? {}, given, [], issues);
  if (issues.length > 0) throw new ValidationError(`The arguments are not in the shape ${tool.name} takes. ${issues[0]?.message ?? ''}`, issues);
  return input;
}

/** How many objects a list takes when the tool names no limit. */
const LONGEST_TOOL_LIST = 100;

function checkedObject(name: string, params: Readonly<Record<string, PluginToolParam>>, given: Record<string, unknown>, at: (string | number)[], issues: { path: (string | number)[]; message: string }[]): Record<string, unknown> {
  const where = (key: string) => [...at, key].join('.');
  for (const key of Object.keys(given)) if (!(key in params)) issues.push({ path: [...at, key], message: `${name} takes no "${where(key)}". It takes: ${Object.keys(params).join(', ') || 'nothing'}.` });
  const input: Record<string, unknown> = {};
  for (const [key, param] of Object.entries(params)) {
    const value = given[key];
    const path = [...at, key];
    const label = where(key);
    if (value === undefined || value === null) {
      if (param.required === true) issues.push({ path, message: `Send "${label}": ${param.description}` });
      continue;
    }
    if (param.type === 'list') {
      const most = param.maxItems ?? LONGEST_TOOL_LIST;
      if (!Array.isArray(value)) issues.push({ path, message: `"${label}" must be a list.` });
      else if (value.length > most) issues.push({ path, message: `"${label}" can hold at most ${most}.` });
      else {
        const items: Record<string, unknown>[] = [];
        value.forEach((item, index) => {
          if (!isRecord(item) || Array.isArray(item)) issues.push({ path: [...path, index], message: `Each of "${label}" must be an object.` });
          else items.push(checkedObject(name, param.items ?? {}, item, [...path, index], issues));
        });
        input[key] = items;
      }
    } else if (param.type === 'string') {
      if (typeof value !== 'string') issues.push({ path, message: `"${label}" must be text.` });
      else if (value.length > (param.maxLength ?? LONGEST_TOOL_TEXT)) issues.push({ path, message: `"${label}" can be at most ${param.maxLength ?? LONGEST_TOOL_TEXT} characters.` });
      else if (param.choices !== undefined && !param.choices.includes(value)) issues.push({ path, message: `"${label}" must be one of: ${param.choices.join(', ')}.` });
      else input[key] = value;
    } else if (param.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) issues.push({ path, message: `"${label}" must be a number.` });
      else if ((param.min !== undefined && value < param.min) || (param.max !== undefined && value > param.max)) issues.push({ path, message: `"${label}" must be between ${param.min ?? '…'} and ${param.max ?? '…'}.` });
      else input[key] = value;
    } else if (typeof value !== 'boolean') issues.push({ path, message: `"${label}" must be true or false.` });
    else input[key] = value;
  }
  return input;
}
