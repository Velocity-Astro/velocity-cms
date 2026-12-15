import type { AccessControl, Actor } from '../access.js';
import { ACCOUNT_PROVIDERS, isAccountProvider, type AccountAnswer, type AccountGrant, type AccountInfo, type AccountProvider, type AccountRequest, type AccountTokens } from '../accounts.js';
import { ConflictError, NotFoundError, ValidationError } from '../errors.js';
import type { EventBus } from '../events.js';
import type { Timestamp } from '../model.js';
import type { AccountLink, Clock, SettingsStore } from '../ports.js';
import type { Sealed, SecretSeal } from '../seal.js';

/** The connection ended at the service (the app was removed, or its tokens ran out): an owner connects again. */
export class AccountEndedError extends ConflictError {}

/** How long a sign-in may take, from Connect to the editor hearing back. */
export const ACCOUNT_SIGN_IN_MS = 15 * 60_000;
/** How long before tokens expire they are renewed, so a request never goes out with one about to stop. */
const RENEW_BEFORE_MS = 60_000;
const PENDING = 'accounts:pending';
const areaOf = (provider: AccountProvider) => `account:${provider}`;
const LONGEST_KEY = 2000;
/** A path on a service's API: one slash first, nothing that leads to another host or up a folder. */
const API_PATH = /^\/(?!\/)[A-Za-z0-9._~\-/%:@]*$/;

/** What the plugins say they need of a service: the scopes to ask for, and who uses it. */
export interface AccountWants {
  readonly scopes: readonly string[];
  readonly usedBy: readonly string[];
}

/** An account as it is kept. The tokens are sealed. */
interface StoredAccount {
  readonly accountId: string;
  readonly accountName: string;
  readonly connectedAt: Timestamp;
  readonly connectedBy: string;
  readonly via: 'link' | 'key';
  /** The scopes it was asked for. */
  readonly scopes: readonly string[];
  readonly tokens: Sealed;
  readonly problem?: string;
}

/** A sign-in that was started and has not come back yet. What it must keep is sealed. */
interface Pending {
  readonly provider: AccountProvider;
  readonly by: string;
  readonly at: number;
  readonly scopes: readonly string[];
  readonly keep: Sealed;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isStored = (value: unknown): value is StoredAccount => isRecord(value) && typeof value['accountId'] === 'string' && typeof value['accountName'] === 'string' && isRecord(value['tokens']);
const isPending = (value: unknown): value is Pending => isRecord(value) && isAccountProvider(value['provider']) && typeof value['by'] === 'string' && typeof value['at'] === 'number' && isRecord(value['keep']);
const isTokens = (value: unknown): value is AccountTokens => isRecord(value) && typeof value['access'] === 'string' && value['access'] !== '';
const randomState = () => [...globalThis.crypto.getRandomValues(new Uint8Array(24))].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * The accounts a site is connected to on other services. An owner connects one with a sign-in
 * at the service (or, where it takes one, a key), and the plugins that declared they need it
 * send their requests through here: none of them ever holds the tokens. Tokens are sealed with
 * the site's secret, renewed before they expire, and never sent to the editor.
 */
export class AccountService {
  #link: AccountLink | null = null;
  #wants: (provider: AccountProvider) => AccountWants = () => ({ scopes: [], usedBy: [] });

  constructor(
    private readonly store: SettingsStore,
    private readonly seal: SecretSeal,
    private readonly access: AccessControl,
    private readonly events: EventBus,
    private readonly clock: Clock,
  ) {}

  /** Tells the service how the site reaches the services. A host calls it once it knows. */
  useLink(link: AccountLink): void {
    this.#link = link;
  }

  /** Tells the service what the plugins need of each service. The plugin host calls it. */
  useWants(wants: (provider: AccountProvider) => AccountWants): void {
    this.#wants = wants;
  }

  /** Every service a running plugin uses or the site is connected to, for the settings screen. Owners only. */
  async list(actor: Actor): Promise<AccountInfo[]> {
    this.access.require(actor, 'settings:manage');
    const available = new Set(await this.#available());
    const listed: AccountInfo[] = [];
    for (const provider of Object.keys(ACCOUNT_PROVIDERS) as AccountProvider[]) {
      const info = await this.#info(provider, available);
      // A service nothing uses is not offered: connecting it would do nothing.
      if (info.connection !== undefined || info.usedBy.length > 0) listed.push(info);
    }
    return listed;
  }

  /** One service, as `list` shows it. Owners only. */
  async get(actor: Actor, provider: string): Promise<AccountInfo> {
    this.access.require(actor, 'settings:manage');
    return this.#info(this.#provider(provider), new Set(await this.#available()));
  }

  /**
   * Starts connecting a service: answers with where the owner's browser goes to sign in and
   * press Allow. It comes back to `returnTo`, which hands what it brought to `finish`. Owners only.
   */
  async start(actor: Actor, provider: string, returnTo: string): Promise<{ readonly url: string }> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'connecting the site to another service');
    const key = this.#provider(provider);
    const link = this.#requireLink();
    if (!(await this.#available()).includes(key)) throw new ConflictError(`This site cannot connect to ${ACCOUNT_PROVIDERS[key]} by signing in yet. Use a key instead, where the plugin takes one.`);
    if (!this.seal.canSeal) throw new ConflictError('This site has no secret to seal the connection with. Set VELOCITY_CMS_SECRET to at least 32 characters, then connect again.');
    const state = randomState();
    const scopes = this.#wants(key).scopes;
    const begun = await link.begin({ provider: key, scopes, returnTo, state });
    const pending: Pending = { provider: key, by: actor.id, at: Date.now(), scopes: [...scopes], keep: await this.seal.seal(begun.keep) };
    await this.#pending((all) => ({ ...all, [state]: pending }));
    return { url: begun.url };
  }

  /**
   * Finishes a sign-in with what the browser came back with (`state`, and the service's answer).
   * Only the owner who started it, and only within `ACCOUNT_SIGN_IN_MS`, can finish it, once.
   */
  async finish(actor: Actor, returned: Readonly<Record<string, string>>): Promise<AccountInfo> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'connecting the site to another service');
    const state = returned['state'] ?? '';
    let found: Pending | undefined;
    if (state !== '') {
      await this.#pending((all) => {
        const candidate = all[state];
        if (isPending(candidate)) found = candidate;
        const { [state]: _taken, ...rest } = all;
        return rest;
      });
    }
    if (found === undefined || found.by !== actor.id || Date.now() - found.at > ACCOUNT_SIGN_IN_MS) {
      throw new ConflictError('This connection was not started here, or it took too long. Press Connect again.');
    }
    const name = ACCOUNT_PROVIDERS[found.provider];
    if (returned['error'] !== undefined) throw new ConflictError(`${name} did not say yes, so nothing was connected. Press Connect to try again.`);
    const keep = await this.seal.open(found.keep);
    if (keep === undefined) throw new ConflictError('This connection could not be finished here. Press Connect again.');
    const grant = await this.#requireLink().finish({ provider: found.provider, returned, keep });
    return this.#keep(actor, found.provider, grant, 'link', found.scopes);
  }

  /** Connects a service with a key an owner pasted, where the service takes one. Owners only. */
  async connectWithKey(actor: Actor, provider: string, key: string): Promise<AccountInfo> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'connecting the site to another service');
    const chosen = this.#provider(provider);
    const typed = key.trim();
    if (typed === '' || typed.length > LONGEST_KEY || /\s/.test(typed)) {
      throw new ValidationError(`That does not look like a ${ACCOUNT_PROVIDERS[chosen]} key.`, [{ path: ['key'], message: typed === '' ? 'Paste the key.' : 'Paste the key as the service shows it, on one line.' }]);
    }
    const grant = await this.#requireLink().identify(chosen, typed);
    return this.#keep(actor, chosen, grant, 'key', this.#wants(chosen).scopes);
  }

  /** Disconnects a service: the service is asked to forget the tokens, and the site forgets them. Owners only. */
  async disconnect(actor: Actor, provider: string): Promise<AccountInfo> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'disconnecting the site from another service');
    const key = this.#provider(provider);
    const kept = await this.store.get(areaOf(key));
    if (kept !== null && isStored(kept.value)) {
      const tokens = await this.#tokens(kept.value);
      if (tokens !== undefined && this.#link !== null) {
        try {
          await this.#link.revoke(key, tokens);
        } catch {
          // The service could not be asked: the site forgets the tokens all the same.
        }
      }
      await this.store.save(areaOf(key), null, kept.revision + 1, kept.revision);
      await this.events.emit('account.changed', { provider: key, connected: false, actor });
    }
    return this.#info(key, new Set(await this.#available()));
  }

  /** Whether the site is connected to a service, and the connection works as far as it knows. */
  async isConnected(provider: AccountProvider): Promise<boolean> {
    const kept = await this.store.get(areaOf(provider));
    return kept !== null && isStored(kept.value) && kept.value.problem === undefined;
  }

  /**
   * Sends a plugin's request to a connected service, renewing the tokens first when they are
   * about to expire. For the plugin host only: it checks the plugin declared the service.
   */
  async request(provider: AccountProvider, request: AccountRequest): Promise<AccountAnswer> {
    const name = ACCOUNT_PROVIDERS[provider];
    if (typeof request.path !== 'string' || !API_PATH.test(request.path) || request.path.includes('..')) {
      throw new ValidationError(`A request to ${name} names a path on its API, such as /v1/orders, and nothing else.`, [{ path: ['path'], message: 'Give a path that starts with one slash.' }]);
    }
    if (request.body !== undefined && request.form !== undefined) throw new ValidationError(`A request to ${name} sends JSON or a form, not both.`, [{ path: ['form'], message: 'Send one.' }]);
    const link = this.#requireLink();
    const found = await this.store.get(areaOf(provider));
    if (found === null || !isStored(found.value)) throw new ConflictError(`${name} is not connected. An owner connects it under Settings, Connected accounts.`);
    let kept = { value: found.value, revision: found.revision };
    if (kept.value.problem !== undefined) throw new ConflictError(`${name} needs connecting again: ${kept.value.problem}`);
    let tokens = await this.#tokens(kept.value);
    if (tokens === undefined) throw new ConflictError(`The connection to ${name} cannot be opened with this site's secret. An owner connects it again under Settings, Connected accounts.`);
    let renewed = false;
    if (tokens.expiresAt !== undefined && tokens.refresh !== undefined && Date.parse(tokens.expiresAt) - Date.parse(this.clock.now()) < RENEW_BEFORE_MS) {
      ({ kept, tokens } = await this.#renew(provider, kept, tokens));
      renewed = true;
    }
    const answer = await link.send(provider, tokens, request);
    if (answer.status !== 401 || renewed || tokens.refresh === undefined) return answer;
    // Refused: the tokens may have ended early. Renewed once, the request is sent once more.
    ({ tokens } = await this.#renew(provider, kept, tokens));
    return link.send(provider, tokens, request);
  }

  /** Renews the tokens and keeps the new ones. Another copy of the site may have renewed them first: then theirs are used. */
  async #renew(provider: AccountProvider, kept: { readonly value: StoredAccount; readonly revision: number }, tokens: AccountTokens): Promise<{ kept: { readonly value: StoredAccount; readonly revision: number }; tokens: AccountTokens }> {
    let fresh: AccountTokens;
    try {
      fresh = await this.#requireLink().renew(provider, tokens);
    } catch (error) {
      if (!(error instanceof AccountEndedError)) throw error;
      const latest = await this.store.get(areaOf(provider));
      // Someone else renewed them a moment ago, which ended these: use theirs.
      if (latest !== null && isStored(latest.value) && latest.revision !== kept.revision) {
        const theirs = await this.#tokens(latest.value);
        if (theirs !== undefined) return { kept: { value: latest.value, revision: latest.revision }, tokens: theirs };
      }
      const problem = 'the service ended the connection. An owner connects it again under Settings, Connected accounts.';
      await this.store.save(areaOf(provider), { ...kept.value, problem }, kept.revision + 1, kept.revision).catch(() => undefined);
      throw new AccountEndedError(`${ACCOUNT_PROVIDERS[provider]} ended the connection. An owner connects it again under Settings, Connected accounts.`);
    }
    const value: StoredAccount = { ...kept.value, tokens: await this.seal.seal(JSON.stringify(fresh)) };
    try {
      await this.store.save(areaOf(provider), value, kept.revision + 1, kept.revision);
      return { kept: { value, revision: kept.revision + 1 }, tokens: fresh };
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      // Kept by another copy meanwhile: the tokens in hand work for this request.
      return { kept, tokens: fresh };
    }
  }

  async #keep(actor: Actor, provider: AccountProvider, grant: AccountGrant, via: 'link' | 'key', scopes: readonly string[]): Promise<AccountInfo> {
    const kept = await this.store.get(areaOf(provider));
    if (kept !== null && isStored(kept.value) && this.#link !== null) {
      const previous = await this.#tokens(kept.value);
      // The tokens this replaces are given back, so an account is never connected twice.
      if (previous !== undefined && previous.access !== grant.tokens.access) await this.#link.revoke(provider, previous).catch(() => undefined);
    }
    const value: StoredAccount = {
      accountId: grant.accountId.slice(0, 200),
      accountName: grant.accountName.replace(/[\p{Cc}<>]/gu, '').slice(0, 120) || ACCOUNT_PROVIDERS[provider],
      connectedAt: this.clock.now(),
      connectedBy: actor.id,
      via,
      scopes: [...(grant.tokens.scopes ?? scopes)],
      tokens: await this.seal.seal(JSON.stringify(grant.tokens)),
    };
    const revision = kept?.revision ?? 0;
    await this.store.save(areaOf(provider), value, revision + 1, kept === null ? null : revision);
    await this.events.emit('account.changed', { provider, connected: true, actor });
    return this.#info(provider, new Set(await this.#available()));
  }

  async #info(provider: AccountProvider, available: ReadonlySet<AccountProvider>): Promise<AccountInfo> {
    const kept = await this.store.get(areaOf(provider));
    const wants = this.#wants(provider);
    const stored = kept !== null && isStored(kept.value) ? kept.value : undefined;
    return {
      provider,
      name: ACCOUNT_PROVIDERS[provider],
      available: available.has(provider),
      takesKey: TAKES_KEY.has(provider),
      usedBy: [...wants.usedBy],
      ...(stored && {
        connection: {
          accountId: stored.accountId,
          accountName: stored.accountName,
          connectedAt: stored.connectedAt,
          via: stored.via,
          ...(stored.problem !== undefined && { problem: stored.problem }),
          // A pasted key grants what its owner gave it, which the site cannot see: nothing is said to be missing.
          missingScopes: stored.via === 'key' ? [] : wants.scopes.filter((scope) => !stored.scopes.includes(scope)),
        },
      }),
    };
  }

  async #tokens(stored: StoredAccount): Promise<AccountTokens | undefined> {
    const opened = await this.seal.open(stored.tokens);
    if (opened === undefined) return undefined;
    try {
      const tokens: unknown = JSON.parse(opened);
      return isTokens(tokens) ? tokens : undefined;
    } catch {
      return undefined;
    }
  }

  async #available(): Promise<AccountProvider[]> {
    if (this.#link === null) return [];
    try {
      return (await this.#link.providers()).filter(isAccountProvider);
    } catch {
      // The site cannot tell which it can connect to: none, until it can.
      return [];
    }
  }

  /** Changes the sign-ins under way, dropping those too old to finish. */
  async #pending(change: (all: Record<string, unknown>) => Record<string, unknown>): Promise<void> {
    for (let tries = 0; ; tries += 1) {
      const kept = await this.store.get(PENDING);
      const all = kept !== null && isRecord(kept.value) ? kept.value : {};
      const fresh = Object.fromEntries(Object.entries(all).filter(([, value]) => isPending(value) && Date.now() - value.at <= ACCOUNT_SIGN_IN_MS));
      const next = change(fresh);
      try {
        await this.store.save(PENDING, next, (kept?.revision ?? 0) + 1, kept === null ? null : kept.revision);
        return;
      } catch (error) {
        // Another sign-in was saved at the same moment: read again and add this one to it.
        if (!(error instanceof ConflictError) || tries >= 3) throw error;
      }
    }
  }

  #provider(provider: string): AccountProvider {
    if (!isAccountProvider(provider)) throw new NotFoundError('Service', provider);
    return provider;
  }

  #requireLink(): AccountLink {
    if (this.#link === null) throw new ConflictError('This site cannot reach other services to connect accounts. Its host has not set that up.');
    return this.#link;
  }
}

/** The services that also take a key pasted by hand, for owners who would rather not sign in through the relay. */
const TAKES_KEY: ReadonlySet<AccountProvider> = new Set(['polar', 'stripe', 'hubspot', 'mailchimp']);
