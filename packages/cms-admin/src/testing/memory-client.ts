import {
  CmsError,
  NotFoundError,
  ValidationError,
  createCms,
  type Actor,
  type Cms,
  type ContactImportReport,
  type ContactImportRow,
  type ContentTypeChanges,
  type ContentTypeDef,
  type FieldArrangement,
  type FieldChanges,
  type FieldSection,
  type Entry,
  type FormChanges,
  type FormDef,
  type NewForm,
  type Submission,
  type Contact,
  type Deal,
  type DealChanges,
  type Forecast,
  type Like,
  type LikeCount,
  type NewDeal,
  type Pipeline,
  type EmailSettings,
  type EmailSettingsChanges,
  type GeneralSettings,
  type HomeLayouts,
  type HomeWidgetPlace,
  type HomeLayoutChanges,
  type GeneralSettingsChanges,
  type StorageSettings,
  type AccountInfo,
  type FormsSettings,
  type FormsSettingsChanges,
  type StorageSettingsChanges,
  type SettingFixedBy,
  type MailFixedBy,
  type PipelineChanges,
  type TeamMember,
  type ContactChanges,
  type ContactNote,
  type NewContact,
  type TimelineItem,
  type SubmissionStatus,
  type NewUpload,
  type Page,
  type Revision,
  type EntryData,
  type PluginInfo,
  type PluginSettings,
  type CustomFields,
  type CustomFieldsChanges,
  type PluginTask,
  type PluginEditorInfo,
  type PluginRouteMethod,
  type PreviewLink,
  type Role,
  type SiteImage,
  type EntryPresence, type PresenceSaid,
} from '@velocity-astro/cms-core';
import {
  InMemoryEntryRepository,
  InMemoryImageLibrary,
  InMemoryLikeStore,
  InMemoryMediaRepository,
  InMemoryMediaStore,
  InMemorySchemaRepository,
} from '@velocity-astro/cms-core/in-memory';
import type { AccessToken, AdminClient, AskedConnection, ConnectedApp, ConnectionAnswer, MadeAccessToken, NewAccessToken, ContactListQuery, DealListQuery, EntryChanges, EntryListQuery, FieldTypeInfo, ImageList, NewEntry, NewPerson, Profile, ProfileChanges, NewType, NewTypeField, Passkey, Person, PluginCall, SessionUser, SiteOwner, SubmissionCounts, SubmissionListQuery, TrashQuery } from '../client/admin-client.js';
import { MemoryPeople } from './memory-people.js';
import { MemoryConnections } from './memory-connections.js';
import { MemoryTokens } from './memory-tokens.js';
import { MEMORY_ACCOUNTS_RETURN, MemoryAccountLink } from './memory-accounts.js';
import { MemoryChallengeRoom, MemoryMailRoom, MemoryStorageRoom } from './memory-mail.js';
import { AdminRequestError, type RequestErrorCode } from '../client/errors.js';

/** Who the setup screen acts as: the site itself, before it has anyone. */
const SETTING_UP = { kind: 'cli', id: 'setup', role: 'owner' } as const;

export interface MemoryAdminClientOptions {
  /** Who is signed in at the start. Leave out to start signed out. */
  readonly user?: SessionUser;
  /** Who a passkey signs in. Leave out to make passkeys fail. */
  readonly passkeyUser?: SessionUser;
  /** The site's setup code, which makes the first owner and, while no email is sent, signs an owner in. */
  readonly setupCode?: string;
  readonly contentTypes?: readonly ContentTypeDef[];
  readonly entries?: readonly Entry[];
  /** The site's images, for image fields. */
  readonly images?: readonly SiteImage[];
  /** Whether the site takes uploads. Defaults to `true`. */
  readonly uploads?: boolean;
  /** The site's forms, made before the first request. */
  readonly forms?: readonly NewForm[];
  /** What visitors sent before the first request, oldest first: the form's key and the answers by field key. */
  readonly submissions?: readonly SeedSubmission[];
  /** The site's plugins, started before the first request. */
  readonly plugins?: readonly unknown[];
  /** What visitors liked before the first request. */
  readonly likes?: readonly Like[];
  /** How Home is laid out at the start: the signed-in person's own layout, and the team's. */
  readonly homeLayouts?: { readonly mine?: readonly HomeWidgetPlace[] | null; readonly site?: readonly HomeWidgetPlace[] | null };
  /** Everyone who can sign in. Defaults to the person signed in at the start. */
  readonly people?: readonly Person[];
  /** The language new entries are written in. Defaults to `en`. */
  readonly defaultLocale?: string;
  /** Gives each upload an address the browser can show, for the preview: nothing serves the files here. Defaults to `false`. */
  readonly showUploads?: boolean;
  /** Who decides how email is sent, when the editor's settings do not. Leave out for the editor's settings to decide. */
  readonly emailFixedBy?: MailFixedBy;
  /** Who names the site, when the editor's settings do not. */
  readonly siteNameFixedBy?: SettingFixedBy;
  /** Who decides where uploads are kept, when the editor's settings do not. Leave out for the editor's settings to decide. */
  readonly storageFixedBy?: SettingFixedBy;
  /** How long each signed-in request takes, in milliseconds, to see what a screen shows while it waits. Defaults to none. */
  readonly delay?: number;
}

/** Something a visitor sent, for a test to start with. */
export interface SeedSubmission {
  readonly form: string;
  readonly sent: Readonly<Record<string, unknown>>;
  readonly page?: string;
  /** True for one the spam checks caught. */
  readonly suspected?: boolean;
}

/** Makes the forms and takes the submissions a test starts with, as the site's own code would. */
export async function seedForms(cms: Cms, forms: readonly NewForm[] = [], submissions: readonly SeedSubmission[] = []): Promise<void> {
  for (const form of forms) await cms.forms.create({ kind: 'user', id: 'seed', role: 'owner' }, form);
  for (const { form, sent, page, suspected } of submissions) {
    await cms.submissions.submit(form, sent, { ...(page !== undefined && { page }), ...(suspected !== undefined && { suspected }) });
  }
}

const KNOWN_CODES: ReadonlySet<string> = new Set<RequestErrorCode>(['validation_failed', 'conflict', 'not_found', 'forbidden']);

/**
 * An `AdminClient` with the real CMS behind it and nothing stored: the services and rules of
 * `cms-core`, over repositories that live in memory. It stands in for the server in tests and in
 * the development preview, so a screen that works here meets the same validation, the same
 * conflicts and the same publishing rules as on a site.
 */
/** Signs this stand-in's preview links. Nothing real is behind them. */
/** The address the in-memory site answers at, as a real site's configured one. */
const MEMORY_SITE = 'https://lakeshore.example';
const PREVIEW_SECRET = 'memory-admin-client-preview-secret';

export class MemoryAdminClient implements AdminClient {
  /** Every address a sign-in link was asked for, in order. */
  readonly linkRequests: string[] = [];
  /** Where each of those links was asked to land in the editor, or `null` for its first screen. */
  readonly linkLandings: (string | null)[] = [];
  readonly #passkeys: Passkey[] = [];
  #passkeysMade = 0;
  /** Set to make the next request fail with this message. */
  failNextWith: string | null = null;

  #user: SessionUser | null;
  readonly #passkeyUser: SessionUser | null;
  readonly #setupCode: string | undefined;
  readonly #defaultLocale: string;
  readonly #cms: Cms;
  /** How this site's email leaves: nothing is sent, and the tests asked for are kept. */
  readonly mail: MemoryMailRoom;
  /** How this site's uploads are kept: in memory, and the tests of a bucket asked for are counted. */
  readonly storage: MemoryStorageRoom;
  /** The challenge service: never reached, and the checks of the keys asked for are counted. */
  readonly challenge = new MemoryChallengeRoom();
  /** The services accounts connect to: never reached, and what plugins sent is kept. */
  readonly accounts = new MemoryAccountLink();
  readonly #people: MemoryPeople;
  readonly #tokens: MemoryTokens;
  readonly #connections: MemoryConnections;
  /** Settles once the content given to the constructor is in place. Every request waits for it. */
  readonly #ready: Promise<void>;
  readonly #delay: number;
  /** Where the browser can show each upload, by name, when `showUploads` is on. */
  readonly #shown: Map<string, string> | null;

  constructor(options: MemoryAdminClientOptions = {}) {
    this.#user = options.user ?? null;
    this.#passkeyUser = options.passkeyUser ?? null;
    this.#setupCode = options.setupCode;
    this.#defaultLocale = options.defaultLocale ?? 'en';
    this.#delay = options.delay ?? 0;
    this.#shown = options.showUploads === true ? new Map() : null;
    this.#people = new MemoryPeople(options.people ?? (options.user ? [options.user] : []));
    this.#tokens = new MemoryTokens(this.#people);
    this.#connections = new MemoryConnections(this.#people);
    const types = new InMemorySchemaRepository();
    const entries = new InMemoryEntryRepository();
    const storage = { files: new InMemoryMediaRepository(), store: new InMemoryMediaStore() };
    const likes = new InMemoryLikeStore();
    const cms = createCms({ types, entries, likes, team: this.#people, previews: { secret: PREVIEW_SECRET }, ...(options.uploads !== false && { media: { storage } }) });
    this.#cms = cms;
    this.mail = new MemoryMailRoom(cms.settings);
    this.mail.fixed = options.emailFixedBy ?? null;
    cms.settings.useMail(this.mail);
    this.storage = new MemoryStorageRoom(cms.settings, options.uploads !== false);
    this.storage.fixed = options.storageFixedBy ?? null;
    cms.settings.useStorage(this.storage);
    cms.settings.useChallenge(this.challenge);
    cms.accounts.useLink(this.accounts);
    cms.settings.useSite({ defaultName: 'Lakeshore Realty', fixedBy: options.siteNameFixedBy ?? null });
    cms.media.include(new InMemoryImageLibrary(options.images));
    this.#ready = (async () => {
      for (const type of options.contentTypes ?? []) await types.save(type);
      for (const entry of options.entries ?? []) await entries.save(entry, { expectedRevision: null, actorId: 'seed' });
      await seedForms(cms, options.forms, options.submissions);
      for (const like of options.likes ?? []) await likes.add(like);
      const seeder = { kind: 'user' as const, id: options.user?.id ?? 'seed', role: 'owner' as const };
      if (options.homeLayouts?.site) await cms.home.saveSite(seeder, { widgets: options.homeLayouts.site, expectedRevision: 0 });
      if (options.homeLayouts?.mine) await cms.home.saveMine(seeder, { widgets: options.homeLayouts.mine, expectedRevision: 0 });
      await cms.plugins.load(options.plugins ?? []);
    })();
  }

  async getSession(): Promise<SessionUser | null> {
    this.#failIfAsked();
    return this.#user;
  }

  async requestSignInLink(email: string, next?: string): Promise<void> {
    this.#failIfAsked();
    this.linkRequests.push(email);
    this.linkLandings.push(next ?? null);
  }

  async signInWithPasskey(): Promise<SessionUser> {
    this.#failIfAsked();
    if (!this.#passkeyUser) throw new Error('No passkey was offered.');
    this.#user = this.#passkeyUser;
    return this.#user;
  }

  async signOut(): Promise<void> {
    this.#failIfAsked();
    this.#user = null;
  }

  async setUpSite(owner: SiteOwner): Promise<SessionUser> {
    this.#failIfAsked();
    await this.#delayed();
    if ((await this.#people.listUsers(SETTING_UP)).length > 0) throw new AdminRequestError('This site already has people who can sign in. Sign in, or ask an owner to invite you.', 'conflict');
    this.#requireSetupCode(owner.code);
    const issues = [
      ...(owner.name.trim() === '' ? [{ path: ['name'], message: 'Enter the person\'s name.' }] : []),
      ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner.email.trim()) ? [] : [{ path: ['email'], message: 'Enter an email address, such as name@example.com.' }]),
    ];
    if (issues[0]) throw new AdminRequestError(issues[0].message, 'validation_failed', issues);
    const person = await this.#people.invite(SETTING_UP, { email: owner.email.trim().toLowerCase(), name: owner.name.trim(), role: 'owner' });
    this.#user = { id: person.id, email: person.email, name: person.name, role: 'owner' };
    return this.#user;
  }

  async signInWithSetupCode(owner: Omit<SiteOwner, 'name'>): Promise<SessionUser> {
    this.#failIfAsked();
    await this.#delayed();
    this.#requireSetupCode(owner.code);
    const person = (await this.#people.listUsers(SETTING_UP)).find((someone) => someone.email === owner.email.trim().toLowerCase() && someone.role === 'owner');
    if (!person) {
      const message = 'No owner of this site signs in with that address. Check it, or ask an owner to sign you in.';
      throw new AdminRequestError(message, 'validation_failed', [{ path: ['email'], message }]);
    }
    this.#user = { id: person.id, email: person.email, name: person.name, role: 'owner' };
    return this.#user;
  }

  #requireSetupCode(code: string): void {
    if (this.#setupCode === undefined) throw new AdminRequestError('This site has no setup code.', 'forbidden');
    if (code.trim() === '') throw new AdminRequestError('Enter the setup code.', 'validation_failed', [{ path: ['code'], message: 'Enter the setup code.' }]);
    if (code.trim() !== this.#setupCode) {
      const message = 'That is not this site\'s setup code. Check it in your hosting settings and try again.';
      throw new AdminRequestError(message, 'validation_failed', [{ path: ['code'], message }]);
    }
  }

  async #delayed(): Promise<void> {
    if (this.#delay > 0) await new Promise((resolve) => setTimeout(resolve, this.#delay));
  }

  listContentTypes(): Promise<readonly ContentTypeDef[]> {
    return this.#request(() => this.#cms.schema.list());
  }

  listArchivedContentTypes(): Promise<readonly ContentTypeDef[]> {
    return this.#request((actor) => this.#cms.schema.listArchived(actor));
  }

  archiveContentType(id: string): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.archive(actor, id));
  }

  restoreContentType(id: string): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.restore(actor, id));
  }

  createContentType(type: NewType): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.create(actor, type));
  }

  updateContentType(id: string, changes: ContentTypeChanges): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.update(actor, id, changes));
  }

  addField(typeId: string, { section, ...field }: NewTypeField, within: readonly string[] = []): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.addField(actor, typeId, field, { within, ...(section !== undefined && { section }) }));
  }

  changeField(typeId: string, fieldId: string, changes: FieldChanges, within?: readonly string[]): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.changeField(actor, typeId, fieldId, changes, within));
  }

  removeField(typeId: string, fieldId: string, within?: readonly string[]): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.removeField(actor, typeId, fieldId, within));
  }

  restoreField(typeId: string, fieldId: string, within?: readonly string[]): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.restoreField(actor, typeId, fieldId, within));
  }

  arrangeFields(typeId: string, arrangement: FieldArrangement): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.arrangeFields(actor, typeId, arrangement));
  }

  setSections(typeId: string, sections: readonly FieldSection[]): Promise<ContentTypeDef> {
    return this.#request((actor) => this.#cms.schema.setSections(actor, typeId, sections));
  }

  listFieldTypes(): Promise<readonly FieldTypeInfo[]> {
    return this.#request(async () => this.#cms.fields.list().map(({ type, editor, takesSubmissions }) => ({ type, editor, takesSubmissions })));
  }

  listImages(): Promise<ImageList> {
    const { media } = this.#cms;
    return this.#request(async (actor) => ({
      items: (await media.images(actor)).map((image) => ({ ...image, url: this.#shown?.get(image.name) ?? image.url })),
      upload: (await media.takesUploads()) ? { maxBytes: media.maxUploadBytes } : null,
    }));
  }

  uploadImage(upload: NewUpload): Promise<SiteImage> {
    return this.#request(async (actor) => {
      const image = await this.#cms.media.upload(actor, upload);
      if (!this.#shown) return image;
      const url = URL.createObjectURL(new Blob([new Uint8Array(upload.bytes)]));
      this.#shown.set(image.name, url);
      return { ...image, url };
    });
  }

  removeImage(name: string): Promise<void> {
    return this.#request((actor) => this.#cms.media.remove(actor, name));
  }

  listEntries(query: EntryListQuery): Promise<Page<Entry>> {
    return this.#request(async (actor) => {
      const type = query.type === undefined ? null : await this.#cms.schema.getByKey(query.type);
      return this.#cms.content.find(actor, {
        order: 'updated',
        limit: query.limit ?? 50,
        offset: query.offset ?? 0,
        ...(type !== null && { typeId: type.id }),
        ...(query.locale !== undefined && { locale: query.locale }),
        ...(query.search !== undefined && { search: query.search }),
        ...(query.translationGroup !== undefined && { translationGroup: query.translationGroup }),
      });
    });
  }

  getEntry(id: string): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.get(actor, id));
  }

  createEntry(entry: NewEntry): Promise<Entry> {
    return this.#request(async (actor) => {
      const type = await this.#cms.schema.getByKey(entry.type);
      return this.#cms.content.create(actor, {
        typeId: type.id,
        locale: entry.locale ?? this.#defaultLocale,
        slug: entry.slug,
        data: entry.data,
      });
    });
  }

  updateEntry(id: string, changes: EntryChanges): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.update(actor, id, changes));
  }

  publishEntry(id: string, expectedRevision: number): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.publish(actor, id, expectedRevision));
  }

  entryPresence(id: string, said: PresenceSaid = {}): Promise<EntryPresence> {
    return this.#request((actor) => this.#cms.presence.here(actor, id, this.#user?.name ?? '', said));
  }

  /** Someone else has an entry open in their editor, as a test or the preview says. They stay for half a minute. */
  async openedBy(id: string, person: { readonly id: string; readonly name: string; readonly at?: string }): Promise<void> {
    await this.#ready;
    await this.#cms.presence.here({ kind: 'user', id: person.id, role: 'editor' }, id, person.name, { ...(person.at !== undefined && { at: person.at }) });
  }

  /** Someone else saves an entry from their own editor, as a test or the preview says: whatever they changed, by field id. */
  async savedBy(id: string, person: { readonly id: string; readonly name: string }, changes: EntryData): Promise<Entry> {
    await this.#ready;
    const actor = { kind: 'user', id: person.id, role: 'editor' } as const;
    await this.#cms.presence.here(actor, id, person.name);
    const entry = await this.#cms.content.get(actor, id);
    return this.#cms.content.update(actor, id, { slug: entry.slug, data: { ...entry.data, ...changes }, expectedRevision: entry.revision });
  }

  /** An agent just worked on an entry in the signed-in person's own session, as a test or the preview says. */
  async touchedInSession(id: string): Promise<void> {
    await this.#request((actor) => this.#cms.presence.touched(actor, id, this.#user?.name ?? ''));
  }

  /** An agent just worked on an entry, as a test or the preview says. */
  async touchedByAgent(id: string, agent: { readonly id: string; readonly name: string }): Promise<void> {
    await this.#ready;
    await this.#cms.presence.touched({ kind: 'agent', id: agent.id, role: 'editor', permissions: ['entry:read', 'entry:write'] }, id, agent.name);
  }

  unpublishEntry(id: string): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.unpublish(actor, id));
  }

  duplicateEntry(id: string): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.duplicate(actor, id));
  }

  scheduleEntry(id: string, input: { readonly at: string; readonly expectedRevision: number }): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.schedule(actor, id, input));
  }

  unscheduleEntry(id: string): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.unschedule(actor, id));
  }

  entryHistory(id: string): Promise<Revision[]> {
    return this.#request((actor) => this.#cms.content.history(actor, id));
  }

  revertEntry(id: string, input: { readonly revision: number; readonly expectedRevision: number }): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.revert(actor, id, input));
  }

  trashEntry(id: string): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.trash(actor, id));
  }

  restoreEntry(id: string): Promise<Entry> {
    return this.#request((actor) => this.#cms.content.restore(actor, id));
  }

  listTrash(query: TrashQuery = {}): Promise<Page<Entry>> {
    return this.#request((actor) =>
      this.#cms.content.find(actor, { trashed: true, order: 'updated', limit: query.limit ?? 50, offset: query.offset ?? 0 }),
    );
  }

  deleteEntry(id: string): Promise<void> {
    return this.#request((actor) => this.#cms.content.delete(actor, id));
  }

  listForms(): Promise<readonly FormDef[]> {
    return this.#request((actor) => this.#cms.forms.list(actor));
  }

  createForm(form: NewForm): Promise<FormDef> {
    return this.#request((actor) => this.#cms.forms.create(actor, form));
  }

  updateForm(id: string, changes: FormChanges): Promise<FormDef> {
    return this.#request((actor) => this.#cms.forms.update(actor, id, changes));
  }

  trashForm(id: string): Promise<FormDef> {
    return this.#request((actor) => this.#cms.forms.trash(actor, id));
  }

  restoreForm(id: string): Promise<FormDef> {
    return this.#request((actor) => this.#cms.forms.restore(actor, id));
  }

  listTrashedForms(): Promise<readonly FormDef[]> {
    return this.#request((actor) => this.#cms.forms.listTrashed(actor));
  }

  deleteForm(id: string): Promise<void> {
    return this.#request((actor) => this.#cms.forms.delete(actor, id));
  }

  listSubmissions(query: SubmissionListQuery): Promise<Page<Submission>> {
    return this.#request((actor) =>
      this.#cms.submissions.find(actor, { formId: query.formId, limit: query.limit ?? 50, offset: query.offset ?? 0, ...(query.status !== undefined && { status: query.status }) }),
    );
  }

  countSubmissions(formId: string): Promise<SubmissionCounts> {
    return this.#request((actor) => this.#cms.submissions.counts(actor, formId));
  }

  markSubmission(id: string, status: SubmissionStatus): Promise<Submission> {
    return this.#request((actor) => this.#cms.submissions.mark(actor, id, status));
  }

  deleteSubmission(id: string): Promise<void> {
    return this.#request((actor) => this.#cms.submissions.delete(actor, id));
  }

  exportSubmissions(formId: string): Promise<string> {
    return this.#request((actor) => this.#cms.submissions.export(actor, formId));
  }

  forgetSender(email: string): Promise<number> {
    return this.#request((actor) => this.#cms.submissions.erase(actor, email));
  }

  listContacts(query: ContactListQuery = {}): Promise<Page<Contact>> {
    return this.#request((actor) =>
      this.#cms.contacts.find(actor, {
        limit: query.limit ?? 50,
        offset: query.offset ?? 0,
        ...(query.search !== undefined && query.search !== '' && { search: query.search }),
        ...(query.stage !== undefined && { stage: query.stage }),
        ...(query.ownerId !== undefined && { ownerId: query.ownerId }),
        ...(query.followUpBy !== undefined && { followUpBy: query.followUpBy }),
      }),
    );
  }

  listDeals(query: DealListQuery = {}): Promise<Page<Deal>> {
    return this.#request((actor) => this.#cms.deals.find(actor, { ...query, limit: query.limit ?? 50, offset: query.offset ?? 0 }));
  }

  createDeal(input: NewDeal): Promise<Deal> {
    return this.#request((actor) => this.#cms.deals.create(actor, input));
  }

  updateDeal(id: string, changes: DealChanges): Promise<Deal> {
    return this.#request((actor) => this.#cms.deals.update(actor, id, changes));
  }

  deleteDeal(id: string): Promise<void> {
    return this.#request((actor) => this.#cms.deals.delete(actor, id));
  }

  getForecast(): Promise<Forecast> {
    return this.#request((actor) => this.#cms.deals.forecast(actor));
  }

  getLikeCounts(typeId: string): Promise<Readonly<Record<string, number>>> {
    return this.#request((actor) => this.#cms.likes.counts(actor, typeId));
  }

  listMostLiked(query: { readonly limit?: number; readonly since?: string } = {}): Promise<readonly LikeCount[]> {
    return this.#request((actor) => this.#cms.likes.top(actor, query));
  }

  getEmailSettings(): Promise<EmailSettings> {
    return this.#request((actor) => this.#cms.settings.email(actor));
  }

  saveEmailSettings(changes: EmailSettingsChanges): Promise<EmailSettings> {
    return this.#request((actor) => this.#cms.settings.saveEmail(actor, changes));
  }

  sendTestEmail(): Promise<void> {
    return this.#request((actor) => this.#cms.settings.testEmail(actor));
  }

  getHomeLayouts(): Promise<HomeLayouts> {
    return this.#request((actor) => this.#cms.home.layouts(actor));
  }

  saveMyHomeLayout(changes: HomeLayoutChanges): Promise<HomeLayouts> {
    return this.#request((actor) => this.#cms.home.saveMine(actor, changes));
  }

  saveSiteHomeLayout(changes: HomeLayoutChanges): Promise<HomeLayouts> {
    return this.#request((actor) => this.#cms.home.saveSite(actor, changes));
  }

  getGeneralSettings(): Promise<GeneralSettings> {
    return this.#request((actor) => this.#cms.settings.general(actor));
  }

  saveGeneralSettings(changes: GeneralSettingsChanges): Promise<GeneralSettings> {
    return this.#request((actor) => this.#cms.settings.saveGeneral(actor, changes));
  }

  getFormsSettings(): Promise<FormsSettings> {
    return this.#request((actor) => this.#cms.settings.forms(actor));
  }

  saveFormsSettings(changes: FormsSettingsChanges): Promise<FormsSettings> {
    return this.#request((actor) => this.#cms.settings.saveForms(actor, changes));
  }

  testFormsSettings(): Promise<void> {
    return this.#request((actor) => this.#cms.settings.testForms(actor));
  }

  listAccounts(): Promise<AccountInfo[]> {
    return this.#request((actor) => this.#cms.accounts.list(actor));
  }

  startAccount(provider: string): Promise<{ readonly url: string }> {
    return this.#request((actor) => this.#cms.accounts.start(actor, provider, MEMORY_ACCOUNTS_RETURN));
  }

  finishAccount(returned: Readonly<Record<string, string>>): Promise<AccountInfo> {
    return this.#request((actor) => this.#cms.accounts.finish(actor, returned));
  }

  connectAccountWithKey(provider: string, key: string): Promise<AccountInfo> {
    return this.#request((actor) => this.#cms.accounts.connectWithKey(actor, provider, key));
  }

  disconnectAccount(provider: string): Promise<AccountInfo> {
    return this.#request((actor) => this.#cms.accounts.disconnect(actor, provider));
  }

  getStorageSettings(): Promise<StorageSettings> {
    return this.#request((actor) => this.#cms.settings.storage(actor));
  }

  saveStorageSettings(changes: StorageSettingsChanges): Promise<StorageSettings> {
    return this.#request((actor) => this.#cms.settings.saveStorage(actor, changes));
  }

  testStorage(): Promise<void> {
    return this.#request((actor) => this.#cms.settings.testStorage(actor));
  }

  getPipeline(): Promise<Pipeline> {
    return this.#request((actor) => this.#cms.pipeline.get(actor));
  }

  savePipeline(changes: PipelineChanges): Promise<Pipeline> {
    return this.#request((actor) => this.#cms.pipeline.save(actor, changes));
  }

  getCustomFields(): Promise<CustomFields> {
    return this.#request((actor) => this.#cms.customFields.get(actor));
  }

  saveCustomFields(changes: CustomFieldsChanges): Promise<CustomFields> {
    return this.#request((actor) => this.#cms.customFields.save(actor, changes));
  }

  listTeam(): Promise<readonly TeamMember[]> {
    return this.#request((actor) => this.#cms.contacts.owners(actor));
  }

  getContact(id: string): Promise<Contact> {
    return this.#request((actor) => this.#cms.contacts.get(actor, id));
  }

  createContact(input: NewContact): Promise<Contact> {
    return this.#request((actor) => this.#cms.contacts.create(actor, input));
  }

  importContacts(rows: readonly ContactImportRow[]): Promise<ContactImportReport> {
    return this.#request((actor) => this.#cms.contacts.import(actor, rows));
  }

  updateContact(id: string, changes: ContactChanges): Promise<Contact> {
    return this.#request((actor) => this.#cms.contacts.update(actor, id, changes));
  }

  eraseContact(id: string): Promise<number> {
    return this.#request((actor) => this.#cms.contacts.erase(actor, id));
  }

  contactTimeline(id: string): Promise<readonly TimelineItem[]> {
    return this.#request((actor) => this.#cms.contacts.timeline(actor, id));
  }

  addContactNote(id: string, text: string): Promise<ContactNote> {
    return this.#request((actor) => this.#cms.contacts.addNote(actor, id, text));
  }

  deleteContactNote(id: string, noteId: string): Promise<void> {
    return this.#request((actor) => this.#cms.contacts.deleteNote(actor, id, noteId));
  }

  exportContact(id: string): Promise<string> {
    return this.#request((actor) => this.#cms.contacts.export(actor, id));
  }

  /** Takes what a visitor sends through a form, as the site's public address would. For tests. */
  async visitorSends(formKey: string, sent: Readonly<Record<string, unknown>>): Promise<Submission> {
    await this.#ready;
    return this.#cms.submissions.submit(formKey, sent);
  }

  previewEntry(id: string): Promise<PreviewLink> {
    return this.#request((actor) => this.#cms.previews.link(actor, id));
  }

  listPeople(): Promise<readonly Person[]> {
    return this.#request((actor) => this.#people.listUsers(actor));
  }

  invitePerson(person: NewPerson): Promise<Person> {
    return this.#request((actor) => this.#people.invite(actor, person));
  }

  changePersonRole(id: string, role: Role): Promise<Person> {
    return this.#request((actor) => this.#people.changeRole(actor, id, role));
  }

  removePerson(id: string): Promise<void> {
    return this.#request((actor) => this.#people.remove(actor, id));
  }

  renamePerson(id: string, name: string): Promise<Person> {
    return this.#request((actor) => this.#people.rename(actor, id, name));
  }

  getProfile(): Promise<Profile> {
    return this.#request((actor) => this.#people.profile(actor));
  }

  async saveProfile(changes: ProfileChanges): Promise<Profile> {
    const saved = await this.#request((actor) => this.#people.updateProfile(actor, changes));
    // The session follows, as the real one does on the next request.
    if (this.#user?.id === saved.id) this.#user = { id: saved.id, email: saved.email, name: saved.name, role: saved.role, ...(saved.image !== undefined && { image: saved.image }) };
    return saved;
  }

  askEmailChange(email: string): Promise<void> {
    return this.#request((actor) => this.#people.askEmailChange(actor, email));
  }

  /** The token of the last link asked for to confirm a new address, as the email would carry it. */
  get lastEmailToken(): string | null {
    return this.#people.lastEmailToken;
  }

  async confirmEmailChange(token: string): Promise<Profile> {
    const saved = await this.#request((actor) => this.#people.confirmEmailChange(actor, token));
    if (this.#user?.id === saved.id) this.#user = { ...this.#user, email: saved.email };
    return saved;
  }

  listTokens(): Promise<readonly AccessToken[]> {
    return this.#request((actor) => this.#tokens.listTokens(actor));
  }

  createToken(token: NewAccessToken): Promise<MadeAccessToken> {
    return this.#request((actor) => this.#tokens.createToken(actor, token));
  }

  revokeToken(id: string): Promise<void> {
    return this.#request((actor) => this.#tokens.revokeToken(actor, id));
  }

  askedConnection(query: string): Promise<AskedConnection> {
    return this.#request((actor) => this.#connections.asked(actor, query));
  }

  answerConnection(query: string, answer: ConnectionAnswer): Promise<{ readonly redirect: string }> {
    return this.#request((actor) => this.#connections.answer(actor, query, answer));
  }

  listConnections(): Promise<readonly ConnectedApp[]> {
    return this.#request((actor) => this.#connections.listConnections(actor));
  }

  disconnect(id: string): Promise<void> {
    return this.#request((actor) => this.#connections.disconnect(actor, id));
  }

  /** The name of every passkey the person has, in the order they were added. */
  get passkeys(): readonly string[] {
    return this.#passkeys.map((passkey) => passkey.name);
  }

  addPasskey(name: string): Promise<void> {
    return this.#request(async () => void this.#passkeys.push({ id: `passkey-${++this.#passkeysMade}`, name, createdAt: new Date().toISOString() }));
  }

  listPlugins(): Promise<readonly PluginInfo[]> {
    return this.#request(async (actor) => this.#cms.plugins.list(actor));
  }

  listPluginEditors(): Promise<readonly PluginEditorInfo[]> {
    return this.#request((actor) => this.#cms.plugins.editors(actor));
  }

  callPlugin(name: string, method: PluginRouteMethod, path: string, input: PluginCall = {}): Promise<unknown> {
    // What a plugin answers crosses the wire as JSON on a real site, so it does here too.
    return this.#request(async (actor) => {
      const answer = await this.#cms.plugins.call(actor, name, method, path, { query: input.query ?? {}, body: method === 'GET' ? undefined : (input.body ?? {}), site: MEMORY_SITE, callbacks: `${MEMORY_SITE}/api/cms/plugins/${name}/callbacks` });
      return answer === undefined ? {} : (JSON.parse(JSON.stringify(answer)) as unknown);
    });
  }

  /** What another service would send one of a plugin's callbacks, for a preview or a test to fill a plugin as a real site's would be. */
  pluginCallback(name: string, path: string, body: string, headers: Readonly<Record<string, string>> = {}): Promise<unknown> {
    return this.#ready.then(() => this.#cms.plugins.callback(name, 'POST', path, { query: {}, headers, body: new TextEncoder().encode(body), address: `${MEMORY_SITE}/api/cms/plugins/${name}/callbacks${path}`, site: MEMORY_SITE }));
  }

  /** Has the plugins' waiting work done now, as a real site does on its next requests. */
  workPlugins(): Promise<void> {
    return this.#cms.plugins.work({ now: true });
  }

  setPluginEnabled(name: string, enabled: boolean): Promise<PluginInfo> {
    return this.#request((actor) => this.#cms.plugins.setEnabled(actor, name, enabled));
  }

  getPluginSettings(name: string): Promise<PluginSettings> {
    return this.#request((actor) => this.#cms.plugins.settings(actor, name));
  }

  savePluginSettings(name: string, values: EntryData): Promise<PluginSettings> {
    return this.#request((actor) => this.#cms.plugins.saveSettings(actor, name, values));
  }

  setPluginSecret(name: string, key: string, value: string | null): Promise<PluginSettings> {
    return this.#request((actor) => this.#cms.plugins.setSecret(actor, name, key, value));
  }

  listPluginTasks(name: string): Promise<readonly PluginTask[]> {
    return this.#request((actor) => this.#cms.plugins.tasks(actor, name));
  }

  retryPluginTask(name: string, id: string): Promise<PluginTask> {
    return this.#request((actor) => this.#cms.plugins.retryTask(actor, name, id));
  }

  listPasskeys(): Promise<readonly Passkey[]> {
    return this.#request(async () => [...this.#passkeys]);
  }

  removePasskey(id: string): Promise<void> {
    return this.#request(async () => {
      const index = this.#passkeys.findIndex((passkey) => passkey.id === id);
      if (index < 0) throw new NotFoundError('Passkey', id);
      this.#passkeys.splice(index, 1);
    });
  }

  /** Runs one signed-in request against the CMS, and reports a refusal the way a server would. */
  async #request<T>(run: (actor: Actor) => Promise<T>): Promise<T> {
    this.#failIfAsked();
    if (!this.#user) throw new AdminRequestError('Sign in to continue.', 'unauthenticated');
    await this.#ready;
    if (this.#delay > 0) await new Promise((resolve) => setTimeout(resolve, this.#delay));
    try {
      return await run({ kind: 'user', id: this.#user.id, role: this.#user.role });
    } catch (error) {
      if (!(error instanceof CmsError)) throw error;
      const code = KNOWN_CODES.has(error.code) ? (error.code as RequestErrorCode) : 'unknown';
      throw new AdminRequestError(error.message, code, error instanceof ValidationError ? error.issues : []);
    }
  }

  #failIfAsked(): void {
    const message = this.failNextWith;
    this.failNextWith = null;
    if (message !== null) throw new Error(message);
  }
}
