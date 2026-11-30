import type { AccessControl, Actor } from '../access.js';
import { ConflictError, ValidationError, type ValidationIssue } from '../errors.js';
import type { EventBus } from '../events.js';
import type { ContentTypeDef, EntryData } from '../model.js';
import type { BucketAccount, ChallengeAccount, ChallengeProvider, EmailProvider, EmailSettings, FormsSettings, GeneralSettings, MailAccount, SettingFixedBy, StorageSettings } from '../model.js';
import type { ChallengeRoom, MailRoom, SettingsStore, StorageRoom } from '../ports.js';
import type { SecretSeal, Sealed } from '../seal.js';

/** How email is sent, as the editor sends it. */
export interface EmailSettingsChanges {
  /** Left out, the provider stays as it is. */
  readonly provider?: EmailProvider;
  /** Who the emails come from: an address, or a name and an address as `Name <address>`. Left out, it stays as it is. */
  readonly from?: string;
  /** The name emails come from. Empty for the site's name; left out, it stays as it is. */
  readonly senderName?: string;
  /** The provider's key. Left out, the one that is saved stays; `null` takes it away. */
  readonly apiKey?: string | null;
  /** The revision the editor loaded. */
  readonly expectedRevision: number;
}

export const EMAIL_PROVIDERS: readonly EmailProvider[] = ['resend'];
export const MAX_EMAIL_FROM_LENGTH = 200;
export const MAX_EMAIL_KEY_LENGTH = 500;
export const MAX_SENDER_NAME_LENGTH = 80;

/**
 * A sender's name as it is kept: words on one line with nothing an email header would read as
 * its own (quotes, angle brackets, a new line). `''` for none, `null` when it cannot be a name.
 */
export function senderNameFrom(typed: string): string | null {
  const name = typed.trim().replace(/\s+/g, ' ');
  if (name.length > MAX_SENDER_NAME_LENGTH || /[\p{Cc}<>"\\]/u.test(name)) return null;
  return name;
}

/** Where uploads are kept, as the editor sends it. */
export interface StorageSettingsChanges {
  /** The storage service's address, over https. */
  readonly endpoint: string;
  readonly bucket: string;
  /** Left out or empty for `auto`. */
  readonly region?: string;
  readonly accessKeyId: string;
  /** The bucket's secret key. Left out, the one that is saved stays; `null` takes it away. */
  readonly secretAccessKey?: string | null;
  /** The revision the editor loaded. */
  readonly expectedRevision: number;
}

export const MAX_STORAGE_FIELD_LENGTH = 300;
export const MAX_SITE_NAME_LENGTH = 80;

/** The site's basics, as the editor sends them. */
export interface GeneralSettingsChanges {
  /** What the site is called. Empty goes back to the name the site's code gives. */
  readonly siteName: string;
  /** The revision the editor loaded. */
  readonly expectedRevision: number;
}

/**
 * What a page of the settings says the site is called: the value of the field its type names
 * (`siteNamePath`), as plain words on one line. `null` when the type names none, when the field
 * is empty, and when what it holds could not be a name.
 */
export function siteNameFrom(type: ContentTypeDef, data: EntryData): string | null {
  if (type.inSettings !== true || type.siteNamePath === undefined) return null;
  let value: unknown = data;
  for (const id of type.siteNamePath) value = typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[id] : undefined;
  if (typeof value !== 'string' || /[\p{Cc}<>]/u.test(value.trim())) return null;
  const name = value.trim().replace(/\s+/g, ' ').slice(0, MAX_SITE_NAME_LENGTH);
  return name === '' ? null : name;
}

/** What the host knows about the site's name. */
export interface SiteNaming {
  /** The name the site's code gives, used while nothing is saved. */
  readonly defaultName: string;
  /** Who names the site when the editor's settings do not, or `null` when they do. */
  readonly fixedBy: SettingFixedBy | null;
}

/** How the site's forms are guarded, as the editor sends it. */
export interface FormsSettingsChanges {
  /** The service the keys are for. Left out, it stays as it is. */
  readonly provider?: ChallengeProvider;
  /** The challenge's site key. Empty, with no secret key saved, for no challenge. */
  readonly siteKey: string;
  /** The challenge's secret key. Left out, the one that is saved stays; `null` takes it away. */
  readonly secretKey?: string | null;
  /** How many posts the forms take from one address in ten minutes. */
  readonly postsPerAddress: number;
  /** The revision the editor loaded. */
  readonly expectedRevision: number;
}

/** What the forms take from one address in ten minutes until an owner says otherwise. */
export const DEFAULT_FORM_POSTS_PER_ADDRESS = 8;
export const MAX_FORM_POSTS_PER_ADDRESS = 100;
export const MAX_CHALLENGE_KEY_LENGTH = 200;
/** The services a site's forms can ask, in the order the editor offers them. */
export const CHALLENGE_PROVIDERS: readonly ChallengeProvider[] = ['turnstile', 'recaptcha'];
const SERVICE_NAME: Readonly<Record<ChallengeProvider, string>> = { turnstile: 'Cloudflare', recaptcha: 'Google' };

const FORMS = 'forms';
/** A challenge's key as the service shows it: letters, digits and a few marks, nothing that could end an attribute or a line. */
const CHALLENGE_KEY = /^[A-Za-z0-9._-]{8,200}$/;

/** The forms part as it is stored. The secret key is sealed. */
interface StoredForms {
  /** Left out by sites that saved their keys before there was a choice: those are Turnstile's. */
  readonly provider?: ChallengeProvider;
  readonly siteKey: string;
  readonly postsPerAddress: number;
  readonly secret?: Sealed;
}

const isStoredForms = (value: unknown): value is StoredForms =>
  typeof value === 'object' && value !== null && typeof (value as { siteKey?: unknown }).siteKey === 'string' && Number.isInteger((value as { postsPerAddress?: unknown }).postsPerAddress);

/** The service stored keys are for: Turnstile's when the keys were saved before there was a choice. */
const providerOf = (forms: StoredForms | null): ChallengeProvider => (forms?.provider !== undefined && CHALLENGE_PROVIDERS.includes(forms.provider) ? forms.provider : 'turnstile');

const GENERAL = 'general';
const isStoredGeneral = (value: unknown): value is { readonly siteName: string } =>
  typeof value === 'object' && value !== null && typeof (value as { siteName?: unknown }).siteName === 'string';

const EMAIL = 'email';
const STORAGE = 'storage';
const BUCKET = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;
const REGION = /^[a-z0-9-]{1,40}$/;

/**
 * A storage service's address as it is kept: `https`, a host by name and nothing after it but a
 * path. `null` for anything else. A number instead of a name, this machine and an address that
 * carries a name and password are refused: what an owner types must not be a way to reach a
 * machine beside the site.
 */
export function storageEndpointFrom(typed: string): string | null {
  const text = typed.trim();
  if (text.length > MAX_STORAGE_FIELD_LENGTH || !URL.canParse(text)) return null;
  const url = new URL(text);
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '' || url.port !== '') return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^[0-9.]+$/.test(host) || host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')) return null;
  return `https://${host}${url.pathname.replace(/\/+$/, '')}`;
}

/** The storage part as it is stored. The secret key is sealed. */
interface StoredStorage {
  readonly endpoint: string;
  readonly bucket: string;
  readonly region: string;
  readonly accessKeyId: string;
  readonly secret?: Sealed;
}

const isStoredStorage = (value: unknown): value is StoredStorage =>
  typeof value === 'object' && value !== null && (['endpoint', 'bucket', 'region', 'accessKeyId'] as const).every((key) => typeof (value as Record<string, unknown>)[key] === 'string');
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;
const NAMED = /^([^<>"\r\n]{1,100})<([^<>]+)>$/;

/** A sender as it is kept: `address`, or `Name <address>`. `null` when it is neither. */
export function senderFrom(typed: string): string | null {
  const text = typed.trim();
  if (ADDRESS.test(text)) return text;
  const named = NAMED.exec(text);
  const name = named?.[1]?.trim();
  const address = named?.[2]?.trim();
  return name && address !== undefined && ADDRESS.test(address) ? `${name} <${address}>` : null;
}

/** The email part as it is stored. The key is sealed. */
interface StoredEmail {
  readonly provider: EmailProvider;
  readonly from: string;
  readonly name?: string;
  readonly key?: Sealed;
}

const isStoredEmail = (value: unknown): value is StoredEmail =>
  typeof value === 'object' && value !== null && typeof (value as { from?: unknown }).from === 'string' && EMAIL_PROVIDERS.includes((value as { provider: EmailProvider }).provider);

/**
 * Owns what an owner sets up for the site in the editor in place of a setting of the server:
 * how its email is sent, to begin with. A key is sealed with the site's secret before it is
 * kept and is never handed back to the editor. Where the server's own settings or the site's
 * code already decide something, they win, and the editor says so.
 */
export class SettingsService {
  #mail: MailRoom | null = null;
  #storage: StorageRoom | null = null;
  #naming: SiteNaming | null = null;
  #challenge: ChallengeRoom | null = null;

  constructor(
    private readonly store: SettingsStore,
    private readonly seal: SecretSeal,
    private readonly access: AccessControl,
    private readonly events: EventBus,
  ) {}

  /** Tells the service how email leaves this site. A host calls it once it knows. */
  useMail(room: MailRoom): void {
    this.#mail = room;
  }

  /** How email is sent, for the settings screen. Owners only. */
  async email(actor: Actor): Promise<EmailSettings> {
    this.access.require(actor, 'settings:manage');
    return this.#shown();
  }

  /** Saves how email is sent. Owners only. */
  async saveEmail(actor: Actor, changes: EmailSettingsChanges): Promise<EmailSettings> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'how the site sends email');
    const kept = await this.store.get(EMAIL);
    const current = kept !== null && isStoredEmail(kept.value) ? kept.value : null;
    const revision = kept?.revision ?? 0;
    if (revision !== changes.expectedRevision) throw new ConflictError('The email settings were changed by someone else. Reload them and try again.');

    const issues: ValidationIssue[] = [];
    const provider = changes.provider ?? current?.provider ?? 'resend';
    if (!EMAIL_PROVIDERS.includes(provider)) issues.push({ path: ['provider'], message: 'Choose one of the email services listed.' });
    // Left out, the sender stays as it is: the name alone can be saved where the server decides the rest.
    const from = changes.from === undefined ? (current?.from ?? '') : changes.from.length > MAX_EMAIL_FROM_LENGTH ? null : senderFrom(changes.from);
    if (from === null) issues.push({ path: ['from'], message: 'Give an address such as hello@example.com, or a name with it: Lakeshore Realty <hello@example.com>.' });
    const name = changes.senderName === undefined ? (current?.name ?? '') : senderNameFrom(changes.senderName);
    if (name === null) issues.push({ path: ['senderName'], message: `Give a name of ${MAX_SENDER_NAME_LENGTH} characters at most, on one line, without quotes or angle brackets.` });
    const typedKey = typeof changes.apiKey === 'string' ? changes.apiKey.trim() : undefined;
    if (typedKey !== undefined && (typedKey === '' || typedKey.length > MAX_EMAIL_KEY_LENGTH || /\s/.test(typedKey))) {
      issues.push({ path: ['apiKey'], message: typedKey === '' ? 'Paste the API key.' : 'This does not look like an API key. Paste it as the email service shows it.' });
    }
    if (issues.length > 0 || from === null || name === null) throw new ValidationError(issues.length === 1 ? 'One thing about the email settings needs another look.' : `${issues.length} things about the email settings need another look.`, issues);

    const key = changes.apiKey === null ? undefined : typedKey !== undefined ? await this.seal.seal(typedKey) : current?.key;
    const next: StoredEmail = { provider, from, ...(name !== '' && { name }), ...(key !== undefined && { key }) };
    await this.store.save(EMAIL, next, revision + 1, kept === null ? null : revision);
    await this.events.emit('settings.saved', { area: 'email', actor });
    return this.#shown();
  }

  /**
   * Sends a test email to whoever asks, the way email is sent now, so they know it works
   * before a sign-in link depends on it. Owners only.
   */
  async testEmail(actor: Actor): Promise<void> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'sending email');
    const room = this.#mail;
    if (room === null || !(await room.canTest())) {
      throw new ConflictError('No test email can be sent yet. Save an API key and a sender first.');
    }
    await room.sendTest(actor);
  }

  /**
   * What the editor's settings give to send email with, for the site's own server, or `null`
   * when they are not complete. No permission is asked, and nothing else may call it: this is
   * the one place a saved key is opened.
   */
  async mailAccount(): Promise<MailAccount | null> {
    const kept = await this.store.get(EMAIL);
    if (kept === null || !isStoredEmail(kept.value) || kept.value.from === '') return null;
    const apiKey = await this.seal.open(kept.value.key);
    return apiKey === undefined ? null : { provider: kept.value.provider, apiKey, from: kept.value.from };
  }

  /**
   * The name an owner gave the sender of the site's emails, or `null` for none, when emails are
   * from the site's name. No permission is asked: it is in the header of every email.
   */
  async senderName(): Promise<string | null> {
    const kept = await this.store.get(EMAIL);
    const name = kept !== null && isStoredEmail(kept.value) ? kept.value.name : undefined;
    return name === undefined || name === '' ? null : name;
  }

  /** Tells the service what the site is called without a setting. A host calls it once it knows. */
  useSite(naming: SiteNaming): void {
    this.#naming = naming;
  }

  /** The site's basics, for the settings screen. Owners only. */
  async general(actor: Actor): Promise<GeneralSettings> {
    this.access.require(actor, 'settings:manage');
    return this.#shownGeneral();
  }

  /** Saves the site's basics. Owners only. */
  async saveGeneral(actor: Actor, changes: GeneralSettingsChanges): Promise<GeneralSettings> {
    this.access.require(actor, 'settings:manage');
    const kept = await this.store.get(GENERAL);
    const revision = kept?.revision ?? 0;
    if (revision !== changes.expectedRevision) throw new ConflictError('The settings were changed by someone else. Reload them and try again.');
    const siteName = changes.siteName.trim().replace(/\s+/g, ' ');
    // A name goes into the subject of an email and the title of a page: nothing in it may start a new line.
    if (siteName.length > MAX_SITE_NAME_LENGTH || /[\p{Cc}<>]/u.test(changes.siteName.trim())) {
      const message = siteName.length > MAX_SITE_NAME_LENGTH ? `Keep the site's name under ${MAX_SITE_NAME_LENGTH} characters.` : 'Give the site\'s name as plain words on one line.';
      throw new ValidationError('The site\'s name needs another look.', [{ path: ['siteName'], message }]);
    }
    await this.store.save(GENERAL, { siteName }, revision + 1, kept === null ? null : revision);
    await this.events.emit('settings.saved', { area: 'general', actor });
    return this.#shownGeneral();
  }

  /**
   * What an owner called the site, or `null` when nothing is saved and the site's own name
   * stands. No permission is asked: a site's name is on its every page.
   */
  async siteName(): Promise<string | null> {
    const kept = await this.store.get(GENERAL);
    return kept !== null && isStoredGeneral(kept.value) && kept.value.siteName !== '' ? kept.value.siteName : null;
  }

  async #shownGeneral(): Promise<GeneralSettings> {
    const kept = await this.store.get(GENERAL);
    const fixedBy = this.#naming?.fixedBy ?? null;
    return {
      siteName: kept !== null && isStoredGeneral(kept.value) ? kept.value.siteName : '',
      defaultSiteName: this.#naming?.defaultName ?? '',
      ...(fixedBy !== null && { fixedBy }),
      revision: kept?.revision ?? 0,
    };
  }

  /** Tells the service how the challenge service is asked. A host calls it once it knows. */
  useChallenge(room: ChallengeRoom): void {
    this.#challenge = room;
  }

  /** How the site's forms are guarded, for the settings screen. Owners only. */
  async forms(actor: Actor): Promise<FormsSettings> {
    this.access.require(actor, 'settings:manage');
    return this.#shownForms();
  }

  /** Saves how the site's forms are guarded. Owners only. */
  async saveForms(actor: Actor, changes: FormsSettingsChanges): Promise<FormsSettings> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'the keys and limits that guard forms');
    const kept = await this.store.get(FORMS);
    const current = kept !== null && isStoredForms(kept.value) ? kept.value : null;
    const revision = kept?.revision ?? 0;
    if (revision !== changes.expectedRevision) throw new ConflictError('The forms settings were changed by someone else. Reload them and try again.');

    const issues: ValidationIssue[] = [];
    const was = providerOf(current);
    const provider = changes.provider ?? was;
    if (!CHALLENGE_PROVIDERS.includes(provider)) issues.push({ path: ['provider'], message: 'Choose one of the spam checks listed.' });
    const service = SERVICE_NAME[provider] ?? 'the service';
    const siteKey = changes.siteKey.trim();
    if (siteKey !== '' && !CHALLENGE_KEY.test(siteKey)) issues.push({ path: ['siteKey'], message: `This does not look like a site key. Paste it as ${service} shows it.` });
    const typedSecret = typeof changes.secretKey === 'string' ? changes.secretKey.trim() : undefined;
    if (typedSecret !== undefined && !CHALLENGE_KEY.test(typedSecret)) {
      issues.push({ path: ['secretKey'], message: typedSecret === '' ? 'Paste the secret key.' : `This does not look like a secret key. Paste it as ${service} shows it.` });
    }
    // A secret key saved for one service means nothing to another: a new service needs its own.
    const keptSecret = provider === was ? current?.secret : undefined;
    if (provider !== was && current?.secret !== undefined && changes.secretKey === undefined && siteKey !== '') {
      issues.push({ path: ['secretKey'], message: `Paste the secret key ${service} gave you. The one saved is for ${SERVICE_NAME[was]}.` });
    }
    const secretStays = changes.secretKey === null ? false : typedSecret !== undefined || keptSecret !== undefined;
    // A secret key with no site key would mark every post as spam: no page could draw the challenge.
    if (siteKey === '' && secretStays) issues.push({ path: ['siteKey'], message: 'Paste the site key too. Forms cannot show the check without it.' });
    const { postsPerAddress } = changes;
    if (!Number.isInteger(postsPerAddress) || postsPerAddress < 1 || postsPerAddress > MAX_FORM_POSTS_PER_ADDRESS) {
      issues.push({ path: ['postsPerAddress'], message: `Give a whole number from 1 to ${MAX_FORM_POSTS_PER_ADDRESS}.` });
    }
    if (issues.length > 0) throw new ValidationError(issues.length === 1 ? 'One thing about the forms settings needs another look.' : `${issues.length} things about the forms settings need another look.`, issues);

    const secret = changes.secretKey === null ? undefined : typedSecret !== undefined ? await this.seal.seal(typedSecret) : keptSecret;
    const next: StoredForms = { provider, siteKey, postsPerAddress, ...(secret !== undefined && { secret }) };
    await this.store.save(FORMS, next, revision + 1, kept === null ? null : revision);
    await this.events.emit('settings.saved', { area: 'forms', actor });
    return this.#shownForms();
  }

  /** Asks the challenge service whether it knows the secret key that is saved. Owners only. */
  async testForms(actor: Actor): Promise<void> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'checking the keys that guard forms');
    if (this.#challenge === null || (await this.challengeAccount()) === null) {
      throw new ConflictError('There are no keys to check yet. Save the site key and the secret key first.');
    }
    await this.#challenge.test();
  }

  /**
   * The challenge the editor's settings name, for the site's own server, or `null` when forms
   * ask for none. No permission is asked, and nothing else may call it: this is the one place
   * the saved secret key is opened.
   */
  async challengeAccount(): Promise<ChallengeAccount | null> {
    const kept = await this.store.get(FORMS);
    if (kept === null || !isStoredForms(kept.value) || kept.value.siteKey === '') return null;
    const secretKey = await this.seal.open(kept.value.secret);
    return secretKey === undefined ? null : { provider: providerOf(kept.value), siteKey: kept.value.siteKey, secretKey };
  }

  /**
   * The site key a page shows the challenge with, or `null` when forms ask for none. No
   * permission is asked: a site key is on every page that has a form.
   */
  async challengeSiteKey(): Promise<string | null> {
    return (await this.challengeAccount())?.siteKey ?? null;
  }

  /**
   * The service and the site key a page shows the challenge with, or `null` when forms ask for
   * none. No permission is asked, and the secret key is not part of it.
   */
  async challengeForPage(): Promise<{ readonly provider: ChallengeProvider; readonly siteKey: string } | null> {
    const account = await this.challengeAccount();
    return account === null ? null : { provider: account.provider, siteKey: account.siteKey };
  }

  /** How many posts the forms take from one address in ten minutes. No permission is asked. */
  async formPostsPerAddress(): Promise<number> {
    const kept = await this.store.get(FORMS);
    return kept !== null && isStoredForms(kept.value) ? kept.value.postsPerAddress : DEFAULT_FORM_POSTS_PER_ADDRESS;
  }

  async #shownForms(): Promise<FormsSettings> {
    const kept = await this.store.get(FORMS);
    const current = kept !== null && isStoredForms(kept.value) ? kept.value : null;
    const hasSecret = current?.secret !== undefined && (await this.seal.open(current.secret)) !== undefined;
    return {
      provider: providerOf(current),
      siteKey: current?.siteKey ?? '',
      hasSecret,
      checking: hasSecret && current.siteKey !== '',
      postsPerAddress: current?.postsPerAddress ?? DEFAULT_FORM_POSTS_PER_ADDRESS,
      revision: kept?.revision ?? 0,
    };
  }

  /** Tells the service how uploads are kept on this site. A host calls it once it knows. */
  useStorage(room: StorageRoom): void {
    this.#storage = room;
  }

  /** Where uploads are kept, for the settings screen. Owners only. */
  async storage(actor: Actor): Promise<StorageSettings> {
    this.access.require(actor, 'settings:manage');
    return this.#shownStorage();
  }

  /** Saves the bucket uploads are kept in. Owners only. */
  async saveStorage(actor: Actor, changes: StorageSettingsChanges): Promise<StorageSettings> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'where uploads are kept');
    const kept = await this.store.get(STORAGE);
    const current = kept !== null && isStoredStorage(kept.value) ? kept.value : null;
    const revision = kept?.revision ?? 0;
    if (revision !== changes.expectedRevision) throw new ConflictError('The storage settings were changed by someone else. Reload them and try again.');

    const issues: ValidationIssue[] = [];
    const endpoint = storageEndpointFrom(changes.endpoint);
    if (endpoint === null) issues.push({ path: ['endpoint'], message: 'Give the storage service\'s address, starting with https://, as the service shows it.' });
    const bucket = changes.bucket.trim();
    if (!BUCKET.test(bucket)) issues.push({ path: ['bucket'], message: 'Give the bucket\'s name as the storage service shows it: lowercase letters, digits, dots and hyphens.' });
    const region = (changes.region ?? '').trim().toLowerCase();
    if (region !== '' && !REGION.test(region)) issues.push({ path: ['region'], message: 'Give the region as the storage service writes it, such as eu-west-1, or leave this empty.' });
    const accessKeyId = changes.accessKeyId.trim();
    if (accessKeyId === '' || accessKeyId.length > MAX_STORAGE_FIELD_LENGTH || /\s/.test(accessKeyId)) issues.push({ path: ['accessKeyId'], message: 'Paste the access key ID.' });
    const typedSecret = typeof changes.secretAccessKey === 'string' ? changes.secretAccessKey.trim() : undefined;
    if (typedSecret !== undefined && (typedSecret === '' || typedSecret.length > MAX_STORAGE_FIELD_LENGTH || /\s/.test(typedSecret))) {
      issues.push({ path: ['secretAccessKey'], message: typedSecret === '' ? 'Paste the secret access key.' : 'This does not look like a secret access key. Paste it as the storage service shows it.' });
    }
    if (issues.length > 0 || endpoint === null) throw new ValidationError(issues.length === 1 ? 'One thing about the storage settings needs another look.' : `${issues.length} things about the storage settings need another look.`, issues);

    const secret = changes.secretAccessKey === null ? undefined : typedSecret !== undefined ? await this.seal.seal(typedSecret) : current?.secret;
    const next: StoredStorage = { endpoint, bucket, region, accessKeyId, ...(secret !== undefined && { secret }) };
    await this.store.save(STORAGE, next, revision + 1, kept === null ? null : revision);
    await this.events.emit('settings.saved', { area: 'storage', actor });
    return this.#shownStorage();
  }

  /** Tries the bucket the settings name: keeps a small file there, reads it back and removes it. Owners only. */
  async testStorage(actor: Actor): Promise<void> {
    this.access.require(actor, 'settings:manage');
    this.access.requireReal(actor, 'checking where uploads are kept');
    if (this.#storage === null || (await this.bucketAccount()) === null) {
      throw new ConflictError('There is no bucket to try yet. Save its address, name and both keys first.');
    }
    await this.#storage.test();
  }

  /**
   * The bucket the editor's settings name, for the site's own server, or `null` when they are
   * not complete. No permission is asked, and nothing else may call it: this is the one place
   * the saved secret key is opened.
   */
  async bucketAccount(): Promise<BucketAccount | null> {
    const kept = await this.store.get(STORAGE);
    if (kept === null || !isStoredStorage(kept.value)) return null;
    const { endpoint, bucket, region, accessKeyId, secret } = kept.value;
    const secretAccessKey = await this.seal.open(secret);
    return secretAccessKey === undefined ? null : { endpoint, bucket, accessKeyId, secretAccessKey, ...(region !== '' && { region }) };
  }

  async #shownStorage(): Promise<StorageSettings> {
    const kept = await this.store.get(STORAGE);
    const current = kept !== null && isStoredStorage(kept.value) ? kept.value : null;
    const hasSecret = current?.secret !== undefined && (await this.seal.open(current.secret)) !== undefined;
    const fixedBy = this.#storage?.fixedBy() ?? null;
    return {
      endpoint: current?.endpoint ?? '',
      bucket: current?.bucket ?? '',
      region: current?.region ?? '',
      accessKeyId: current?.accessKeyId ?? '',
      hasSecret,
      ...(fixedBy !== null && { fixedBy }),
      keeping: (await this.#storage?.keeping()) ?? (hasSecret ? 'bucket' : 'none'),
      revision: kept?.revision ?? 0,
    };
  }

  async #shown(): Promise<EmailSettings> {
    const kept = await this.store.get(EMAIL);
    const current = kept !== null && isStoredEmail(kept.value) ? kept.value : null;
    // A key sealed with a secret the site no longer has is as good as none: it is asked for again.
    const hasKey = current?.key !== undefined && (await this.seal.open(current.key)) !== undefined;
    const fixedBy = this.#mail?.fixedBy() ?? null;
    const namedBy = this.#mail?.namesSender?.() ?? null;
    const complete = hasKey && current.from !== '';
    return {
      provider: current?.provider ?? 'resend',
      from: current?.from ?? '',
      senderName: current?.name ?? '',
      ...(namedBy !== null && { senderNameFixedBy: namedBy }),
      hasKey,
      ...(fixedBy !== null && { fixedBy }),
      sending: fixedBy !== null || complete,
      canTest: (await this.#mail?.canTest()) ?? false,
      revision: kept?.revision ?? 0,
    };
  }
}
