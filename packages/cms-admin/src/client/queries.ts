import { MutationCache, QueryCache, QueryClient, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import type { HomeLayoutChanges, AccountInfo, PresentOther, PresenceSaid, FormsSettingsChanges, GeneralSettingsChanges, EmailSettingsChanges, StorageSettingsChanges, ContactImportReport, ContactImportRow, ContentTypeChanges, EntryData, ContentTypeDef, Entry, FieldArrangement, FieldChanges, FieldSection, Contact, ContactChanges, DealChanges, NewDeal, Page, PipelineChanges, CustomFieldsChanges, FormChanges, FormDef, NewContact, NewForm, NewUpload, Role, SubmissionStatus } from '@velocity-astro/cms-core';
import type { ConnectionAnswer, ContactListQuery, DealListQuery, EntryChanges, EntryListQuery, ImageList, NewAccessToken, NewEntry, NewPerson, Profile, ProfileChanges, NewType, NewTypeField, SiteOwner, SubmissionListQuery } from './admin-client.js';
import { useEffect, useRef } from 'react';
import { AdminRequestError } from './errors.js';
import { useClient } from './client-context.js';

/**
 * Every request the screens make, in one place, so each has one cache key and screens never
 * call the client directly.
 */
const keys = {
  session: ['session'] as const,
  contentTypes: ['content-types'] as const,
  archivedContentTypes: ['archived-content-types'] as const,
  fieldTypes: ['field-types'] as const,
  images: ['images'] as const,
  people: ['people'] as const,
  profile: ['profile'] as const,
  justUploaded: ['just-uploaded'] as const,
  tokens: ['tokens'] as const,
  connections: ['connections'] as const,
  askedConnection: (query: string) => ['connections', 'asked', query] as const,
  passkeys: ['passkeys'] as const,
  plugins: ['plugins'] as const,
  pluginEditors: ['plugin-editors'] as const,
  pluginSettings: (name: string) => ['plugins', name, 'settings'] as const,
  pluginTasks: (name: string) => ['plugins', name, 'tasks'] as const,
  /** Every list of entries starts with this, so one call marks them all out of date. */
  entryLists: ['entries'] as const,
  trash: ['entries', 'trash'] as const,
  entries: (query: EntryListQuery) => ['entries', query] as const,
  entry: (id: string) => ['entry', id] as const,
  entryPresence: (id: string) => ['entry-presence', id] as const,
  /** The last revision of an entry this editor made itself. Not a request: a note kept beside them. */
  entryWritten: (id: string) => ['entry-written', id] as const,
  forms: ['forms'] as const,
  trashedForms: ['forms', 'trash'] as const,
  /** Everything about what forms were sent starts with this, so one call marks it all out of date. */
  submissions: ['submissions'] as const,
  submissionList: (query: SubmissionListQuery) => ['submissions', 'list', query] as const,
  submissionCounts: (formId: string) => ['submissions', 'counts', formId] as const,
  /** Everything about contacts starts with this, so one call marks it all out of date. */
  contacts: ['contacts'] as const,
  contactList: (query: ContactListQuery) => ['contacts', 'list', query] as const,
  contact: (id: string) => ['contacts', 'one', id] as const,
  contactTimeline: (id: string) => ['contacts', 'timeline', id] as const,
  pipeline: ['contacts', 'pipeline'] as const,
  customFields: ['contacts', 'custom-fields'] as const,
  /** Everything about deals starts with this. A change to contacts or the pipeline marks it out of date too. */
  deals: ['contacts', 'deals'] as const,
  dealList: (query: DealListQuery) => ['contacts', 'deals', 'list', query] as const,
  forecast: ['contacts', 'deals', 'forecast'] as const,
  /** Everything about likes starts with this. */
  likes: ['likes'] as const,
  likeCounts: (typeId: string) => ['likes', 'counts', typeId] as const,
  mostLiked: (since: string | undefined) => ['likes', 'top', since ?? 'ever'] as const,
  team: ['team'] as const,
  emailSettings: ['settings', 'email'] as const,
  storageSettings: ['settings', 'storage'] as const,
  formsSettings: ['settings', 'forms'] as const,
  generalSettings: ['settings', 'general'] as const,
  homeLayouts: ['home-layout'] as const,
  accounts: ['settings', 'accounts'] as const,
};

/**
 * The cache every request goes through, one per app. When the server answers any request with
 * "sign in first" (the session ended, or was ended elsewhere), the app learns that nobody is
 * signed in, and the frame shows the sign-in screen.
 */
export function createQueryCache(): QueryClient {
  const signedOut = (error: unknown) => {
    if (error instanceof AdminRequestError && error.code === 'unauthenticated') client.setQueryData(keys.session, null);
  };
  const client = new QueryClient({
    queryCache: new QueryCache({ onError: signedOut }),
    mutationCache: new MutationCache({ onError: signedOut }),
    // A request is always tried, connection or not: one held back until the connection returns
    // shows a spinner with no end, where a failure says what happened and offers another try.
    defaultOptions: { queries: { retry: false, staleTime: 30_000, networkMode: 'always' }, mutations: { networkMode: 'always' } },
  });
  return client;
}

export function useSession() {
  const client = useClient();
  return useQuery({ queryKey: keys.session, queryFn: () => client.getSession() });
}

export function useContentTypes() {
  const client = useClient();
  return useQuery({ queryKey: keys.contentTypes, queryFn: () => client.listContentTypes() });
}

/** What every change to a content type does afterwards: show the new version everywhere, without asking again. */
function useTypeChanged() {
  const cache = useQueryClient();
  return (type: ContentTypeDef) => {
    cache.setQueryData<readonly ContentTypeDef[]>(keys.contentTypes, (types) =>
      types ? [...types.filter((existing) => existing.id !== type.id), type].sort((a, b) => a.key.localeCompare(b.key)) : types,
    );
    // A list of entries shows a type's fields as columns.
    void cache.invalidateQueries({ queryKey: keys.entryLists });
  };
}

export function useCreateContentType() {
  const client = useClient();
  return useMutation({ mutationFn: (type: NewType) => client.createContentType(type), onSuccess: useTypeChanged() });
}

/** The archived content types. Asked for only where they are shown. */
export function useArchivedContentTypes() {
  const client = useClient();
  return useQuery({ queryKey: keys.archivedContentTypes, queryFn: () => client.listArchivedContentTypes() });
}

/** What archiving and restoring do afterwards: the type moves between the two lists, and its entries with it. */
function useTypeMoved() {
  const cache = useQueryClient();
  return () => {
    void cache.invalidateQueries({ queryKey: keys.contentTypes });
    void cache.invalidateQueries({ queryKey: keys.archivedContentTypes });
    void cache.invalidateQueries({ queryKey: keys.entryLists });
  };
}

export function useArchiveContentType() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.archiveContentType(id), onSuccess: useTypeMoved() });
}

export function useRestoreContentType() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.restoreContentType(id), onSuccess: useTypeMoved() });
}

export function useUpdateContentType() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: ContentTypeChanges }) => client.updateContentType(id, changes),
    onSuccess: useTypeChanged(),
  });
}

export function useAddField() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ typeId, field, within }: { typeId: string; field: NewTypeField; within?: readonly string[] }) => client.addField(typeId, field, within),
    onSuccess: useTypeChanged(),
  });
}

/** Changes a field and, when `arrangement` says so, where it is shown: one action to the person. */
export function useChangeField() {
  const client = useClient();
  return useMutation({
    mutationFn: async ({ typeId, fieldId, changes, arrangement, within }: { typeId: string; fieldId: string; changes: FieldChanges; arrangement?: FieldArrangement; within?: readonly string[] }) => {
      const changed = await client.changeField(typeId, fieldId, changes, within);
      return arrangement ? client.arrangeFields(typeId, arrangement) : changed;
    },
    onSuccess: useTypeChanged(),
  });
}

export function useRemoveField() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ typeId, fieldId, within }: { typeId: string; fieldId: string; within?: readonly string[] }) => client.removeField(typeId, fieldId, within),
    onSuccess: useTypeChanged(),
  });
}

export function useRestoreField() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ typeId, fieldId, within }: { typeId: string; fieldId: string; within?: readonly string[] }) => client.restoreField(typeId, fieldId, within),
    onSuccess: useTypeChanged(),
  });
}

export function useSetSections() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ typeId, sections }: { typeId: string; sections: readonly FieldSection[] }) => client.setSections(typeId, sections),
    onSuccess: useTypeChanged(),
  });
}

export function useArrangeFields() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ typeId, arrangement }: { typeId: string; arrangement: FieldArrangement }) => client.arrangeFields(typeId, arrangement),
    onSuccess: useTypeChanged(),
  });
}

/** The most the server hands over in one answer. A list asked for with this limit is meant whole. */
const MOST = 200;
/** A stop for a list that never ends, far past what a screen can show. */
const WHOLE_STOPS_AT = 10_000;

/**
 * A list read to its end. A screen that asks for the most the server gives in one answer means
 * the whole list, so the answers that follow are read too: a list never stops short in silence.
 */
/** How many of each kind the search shows. */
export const FOUND_AT_MOST = 6;

async function whole<T, Q extends { readonly limit?: number; readonly offset?: number }>(query: Q, list: (query: Q) => Promise<Page<T>>): Promise<Page<T>> {
  const first = await list(query);
  if (query.limit !== MOST || query.offset !== undefined) return first;
  // Once the first answer says how many there are, the rest are asked for together, not one
  // after another: on a hosted database each answer is a trip, and a long list was many in a row.
  const offsets: number[] = [];
  for (let offset = first.items.length; first.items.length > 0 && offset < Math.min(first.total, WHOLE_STOPS_AT); offset += MOST) offsets.push(offset);
  const rest = await Promise.all(offsets.map((offset) => list({ ...query, offset })));
  const items = [...first.items];
  for (const next of rest) {
    if (next.items.length === 0) break;
    items.push(...next.items);
  }
  return { items, total: first.total };
}

export function useEntries(query: EntryListQuery) {
  const client = useClient();
  return useQuery({ queryKey: keys.entries(query), queryFn: () => whole(query, (asked) => client.listEntries(asked)) });
}

/**
 * The versions of one entry in its languages, found by its translation group: a few entries,
 * where reading the whole type to find them downloaded every entry of it with each one opened.
 */
export function useTranslations(type: string, translationGroup: string | undefined) {
  const client = useClient();
  const query: EntryListQuery = { type, translationGroup: translationGroup ?? '', limit: MOST };
  return useQuery({ queryKey: keys.entries(query), queryFn: () => whole(query, (asked) => client.listEntries(asked)), enabled: translationGroup !== undefined });
}

/**
 * What the search finds of the site's content as it is typed: a few entries of any type, most
 * recently saved first. What was on screen stays while the next answer is on its way.
 */
export function useFoundEntries(words: string, isWanted: boolean) {
  const client = useClient();
  // Enough for each entry found to come with its other languages, so the editor's own is among them.
  const query: EntryListQuery = { search: words, limit: FOUND_AT_MOST * 4 };
  return useQuery({ queryKey: keys.entries(query), queryFn: () => client.listEntries(query), enabled: isWanted && words !== '', placeholderData: (previous) => previous });
}

/** The entries of several content types at once, one request each, sharing the lists' cache. */
export function useEntriesOfTypes(queries: readonly EntryListQuery[]) {
  const client = useClient();
  return useQueries({
    queries: queries.map((query) => ({ queryKey: keys.entries(query), queryFn: () => whole(query, (asked) => client.listEntries(asked)) })),
  });
}

/** Field types change only when the site is redeployed, so they are fetched once. */
export function useFieldTypes() {
  const client = useClient();
  return useQuery({ queryKey: keys.fieldTypes, queryFn: () => client.listFieldTypes(), staleTime: Infinity });
}

/** The site's images change only when someone here uploads one, so they are fetched once. */
export function useImages() {
  const client = useClient();
  return useQuery({ queryKey: keys.images, queryFn: () => client.listImages(), staleTime: Infinity, select: (list) => list.items });
}

/** Whether the site takes uploads, and how large one may be. `null` when it takes none. */
export function useUploadRules() {
  const client = useClient();
  return useQuery({ queryKey: keys.images, queryFn: () => client.listImages(), staleTime: Infinity, select: (list) => list.upload });
}

/** Adds an image, which then shows among the others without asking the server again. */
export function useRemoveImage() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => client.removeImage(name),
    onSuccess: (_nothing, name) => {
      cache.setQueryData<ImageList>(keys.images, (list) => (list ? { ...list, items: list.items.filter((image) => image.name !== name) } : list));
    },
  });
}

export function useUploadImage() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (upload: NewUpload) => client.uploadImage(upload),
    onSuccess: (image) => {
      cache.setQueryData<ImageList>(keys.images, (list) =>
        list ? { ...list, items: [...list.items, image].sort((a, b) => a.name.localeCompare(b.name)) } : list,
      );
      cache.setQueryData<readonly string[]>(keys.justUploaded, (names = []) => [image.name, ...names.filter((name) => name !== image.name)]);
    },
  });
}

/**
 * The names of the images uploaded since the editor opened, latest first, so every library can
 * mark them. They are kept in this tab only, and go when it closes.
 */
export function useJustUploaded(): ReadonlySet<string> {
  const cache = useQueryClient();
  const names = useQuery({
    queryKey: keys.justUploaded,
    queryFn: () => cache.getQueryData<readonly string[]>(keys.justUploaded) ?? [],
    initialData: [] as readonly string[],
    staleTime: Infinity,
  });
  return new Set(names.data);
}

/** How often an open entry's editor says it is still there, in milliseconds, and learns who else is and whether the entry moved on. */
export const ENTRY_WATCH_MS = 5_000;

/**
 * One entry. Not fetched while `id` is `null`, which is how a new entry's screen asks.
 *
 * An entry is open for a long time, and someone else (a person, or an agent over MCP) may save it
 * meanwhile: it is asked for again whenever its tab is come back to, and whenever
 * `useEntryPresence` hears that it moved on. An answer that says nothing new changes nothing.
 */
export function useEntry(id: string | null) {
  const client = useClient();
  return useQuery({
    queryKey: keys.entry(id ?? ''),
    queryFn: () => client.getEntry(id ?? ''),
    enabled: id !== null,
    refetchOnWindowFocus: 'always',
  });
}

const NOBODY: readonly PresentOther[] = [];
/** How often it is asked while someone else is at the entry too, so two who work on one page see each other's changes as they are saved. */
export const ENTRY_TOGETHER_MS = 1_500;

export interface EntryCompany {
  /** Who else is at the entry now. */
  readonly others: readonly PresentOther[];
  /** Who saved the entry since the revision this editor said it holds, latest first. None when it is up to date, or nobody can say. */
  readonly savedBy: readonly PresentOther[];
  /** The entry's revision as of the last answer, or 0 before the first: what `savedBy` is true of. */
  readonly revision: number;
  /** Asks now, without waiting for the next turn. */
  readonly ask: () => void;
}

/**
 * Who else is at an entry while it is open here: people with it open in their editor, and agents
 * that worked on it a moment ago. Asking is also how this editor says it is there, and where
 * (`said`, read as it is each time), every few seconds while its tab is in view, and how it learns
 * that the entry was saved somewhere else and by whom: the entry is then asked for again, and its
 * form brings the newer version in. While someone else is there too it asks more often.
 */
export function useEntryPresence(id: string | null, said?: () => PresenceSaid): EntryCompany {
  const client = useClient();
  const cache = useQueryClient();
  const saying = useRef(said);
  saying.current = said;
  const presence = useQuery({
    queryKey: keys.entryPresence(id ?? ''),
    queryFn: async () => {
      const now = await client.entryPresence(id ?? '', saying.current?.() ?? {});
      const held = cache.getQueryData<Entry>(keys.entry(id ?? ''));
      if (held !== undefined && now.revision > held.revision) void cache.invalidateQueries({ queryKey: keys.entry(id ?? ''), exact: true });
      return now;
    },
    enabled: id !== null,
    refetchInterval: (query) => ((query.state.data?.others.length ?? 0) > 0 ? ENTRY_TOGETHER_MS : ENTRY_WATCH_MS),
    refetchOnWindowFocus: 'always',
    // Who was there a while ago says nothing of who is there now.
    staleTime: 0,
    gcTime: 0,
  });
  // A window that was behind another, or a computer that slept, may not have asked for a while and
  // is not always told it is in view again: coming back to it asks at once.
  const { refetch } = presence;
  useEffect(() => {
    if (id === null) return;
    const ask = () => void refetch();
    const events = ['focus', 'pageshow', 'online'] as const;
    for (const event of events) window.addEventListener(event, ask);
    return () => {
      for (const event of events) window.removeEventListener(event, ask);
    };
  }, [id, refetch]);
  // The same lists while nobody came or went, so nothing is drawn again every few seconds.
  return { others: presence.data?.others ?? NOBODY, savedBy: presence.data?.savedBy ?? NOBODY, revision: presence.data?.revision ?? 0, ask: () => void presence.refetch() };
}

/** Asks for an entry again now, and answers once it is here: after a save was refused because someone else saved first. */
export function useRefreshEntry() {
  const client = useClient();
  const cache = useQueryClient();
  return (id: string): Promise<Entry> => cache.fetchQuery({ queryKey: keys.entry(id), queryFn: () => client.getEntry(id), staleTime: 0 });
}

/**
 * Says whether a revision of an entry was made from this editor (a save, a publish, a schedule),
 * so a form can tell its own changes from someone else's.
 */
export function useWroteEntry() {
  const cache = useQueryClient();
  return (id: string, revision: number) => cache.getQueryData<number>(keys.entryWritten(id)) === revision;
}

/**
 * Whether a change to an entry could move it in a list shown beside it (a picker, its other
 * languages): a new entry, or a new address, language, state or time to publish. A save of what
 * it holds, which autosave makes every few seconds while someone types, is not one.
 */
export function movesLists(before: Entry | undefined, after: Entry): boolean {
  return (
    before === undefined ||
    before.slug !== after.slug ||
    before.locale !== after.locale ||
    before.translationGroup !== after.translationGroup ||
    before.status !== after.status ||
    before.published?.revision !== after.published?.revision ||
    before.publishAt !== after.publishAt ||
    before.deletedAt !== after.deletedAt
  );
}

/**
 * What every change to an entry does afterwards: show the new version and mark the lists out of
 * date. A list on screen is asked for again at once only when the change could move the entry in
 * it; after a plain save it is asked for again the next time it is shown, so autosave no longer
 * reloads every list beside the form each time typing pauses.
 */
function useEntryChanged() {
  const cache = useQueryClient();
  return (entry: Entry) => {
    const before = cache.getQueryData<Entry>(keys.entry(entry.id));
    // An answer still on its way was asked for before this change, and would put the older version back.
    void cache.cancelQueries({ queryKey: keys.entry(entry.id), exact: true });
    cache.setQueryData(keys.entry(entry.id), entry);
    cache.setQueryData(keys.entryWritten(entry.id), entry.revision);
    void cache.invalidateQueries({ queryKey: keys.entryLists, refetchType: movesLists(before, entry) ? 'active' : 'none' });
    // Every change is a new line in the entry's history.
    void cache.invalidateQueries({ queryKey: [...keys.entry(entry.id), 'history'] });
  };
}

export function useCreateEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (entry: NewEntry) => client.createEntry(entry), onSuccess: useEntryChanged() });
}

export function useUpdateEntry() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: EntryChanges }) => client.updateEntry(id, changes),
    onSuccess: useEntryChanged(),
  });
}

export function usePublishEntry() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ id, expectedRevision }: { id: string; expectedRevision: number }) => client.publishEntry(id, expectedRevision),
    onSuccess: useEntryChanged(),
  });
}

export function useUnpublishEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.unpublishEntry(id), onSuccess: useEntryChanged() });
}

/** Asks for a link each time: a link runs out, so it is never kept. */
/** The entries in the trash. Kept with the lists, so whatever changes an entry refreshes it. */
export function useTrash() {
  const client = useClient();
  return useQuery({ queryKey: keys.trash, queryFn: () => whole({ limit: MOST }, (asked) => client.listTrash(asked)) });
}

export function useDuplicateEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.duplicateEntry(id), onSuccess: useEntryChanged() });
}

export function useScheduleEntry() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { readonly id: string; readonly at: string; readonly expectedRevision: number }) => client.scheduleEntry(id, input),
    onSuccess: useEntryChanged(),
  });
}

export function useUnscheduleEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.unscheduleEntry(id), onSuccess: useEntryChanged() });
}

/** Every save of an entry, the latest first. Asked for only once someone opens its history. */
export function useEntryHistory(id: string, isAsked = true) {
  const client = useClient();
  return useQuery({ queryKey: [...keys.entry(id), 'history'], queryFn: () => client.entryHistory(id), enabled: isAsked });
}

export function useRevertEntry() {
  const client = useClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { readonly id: string; readonly revision: number; readonly expectedRevision: number }) => client.revertEntry(id, input),
    onSuccess: useEntryChanged(),
  });
}

export function useTrashEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.trashEntry(id), onSuccess: useEntryChanged() });
}

export function useRestoreEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.restoreEntry(id), onSuccess: useEntryChanged() });
}

export function useDeleteEntry() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.deleteEntry(id),
    onSuccess: (_, id) => {
      cache.removeQueries({ queryKey: keys.entry(id) });
      void cache.invalidateQueries({ queryKey: keys.entryLists });
    },
  });
}

export function useForms() {
  const client = useClient();
  return useQuery({ queryKey: keys.forms, queryFn: () => client.listForms() });
}

/** The forms in the trash. Asked for only where they are shown. */
export function useTrashedForms(isAsked = true) {
  const client = useClient();
  return useQuery({ queryKey: keys.trashedForms, queryFn: () => client.listTrashedForms(), enabled: isAsked });
}

/** What every change to a form does afterwards: show the new version everywhere, without asking again. */
function useFormChanged() {
  const cache = useQueryClient();
  return (form: FormDef) => {
    cache.setQueryData<readonly FormDef[]>(keys.forms, (forms) =>
      forms ? [...forms.filter((existing) => existing.id !== form.id), form].sort((a, b) => a.key.localeCompare(b.key)) : forms,
    );
  };
}

/** What moving a form to the trash, out of it or away for good does afterwards. */
function useFormMoved() {
  const cache = useQueryClient();
  return () => {
    void cache.invalidateQueries({ queryKey: keys.forms });
    void cache.invalidateQueries({ queryKey: keys.submissions });
  };
}

export function useCreateForm() {
  const client = useClient();
  return useMutation({ mutationFn: (form: NewForm) => client.createForm(form), onSuccess: useFormChanged() });
}

export function useUpdateForm() {
  const client = useClient();
  const cache = useQueryClient();
  // Refused, perhaps because someone else saved first: the forms as they are now are asked for.
  return useMutation({ mutationFn: ({ id, changes }: { id: string; changes: FormChanges }) => client.updateForm(id, changes), onSuccess: useFormChanged(), onError: () => cache.invalidateQueries({ queryKey: keys.forms }) });
}

export function useTrashForm() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.trashForm(id), onSuccess: useFormMoved() });
}

export function useRestoreForm() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.restoreForm(id), onSuccess: useFormMoved() });
}

export function useDeleteForm() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.deleteForm(id), onSuccess: useFormMoved() });
}

/** What a form was sent. `isAsked` is false for someone who may not read submissions. */
export function useSubmissions(query: SubmissionListQuery, isAsked = true) {
  const client = useClient();
  return useQuery({ queryKey: keys.submissionList(query), queryFn: () => whole(query, (asked) => client.listSubmissions(asked)), enabled: isAsked });
}

export function useSubmissionCounts(formId: string, isAsked = true) {
  const client = useClient();
  return useQuery({ queryKey: keys.submissionCounts(formId), queryFn: () => client.countSubmissions(formId), enabled: isAsked });
}

/** The counts of several forms at once, in the order asked, for a list of forms. */
export function useSubmissionCountsOf(formIds: readonly string[], isAsked = true) {
  const client = useClient();
  return useQueries({ queries: formIds.map((formId) => ({ queryKey: keys.submissionCounts(formId), queryFn: () => client.countSubmissions(formId), enabled: isAsked })) });
}

/** Every submission of each form, read to the end, asked for together: what Home counts by day. For those who may read them. */
export function useSubmissionLists(formIds: readonly string[], isAsked = true) {
  const client = useClient();
  return useQueries({
    queries: formIds.map((formId) => {
      const query: SubmissionListQuery = { formId, limit: MOST };
      return { queryKey: keys.submissionList(query), queryFn: () => whole(query, (asked) => client.listSubmissions(asked)), enabled: isAsked };
    }),
  });
}

/** What every change to a submission does afterwards: the lists and the counts are asked for again. */
function useSubmissionsChanged() {
  const cache = useQueryClient();
  return () => void cache.invalidateQueries({ queryKey: keys.submissions });
}

export function useMarkSubmission() {
  const client = useClient();
  return useMutation({ mutationFn: ({ id, status }: { id: string; status: SubmissionStatus }) => client.markSubmission(id, status), onSuccess: useSubmissionsChanged() });
}

export function useDeleteSubmission() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.deleteSubmission(id), onSuccess: useSubmissionsChanged() });
}

/** Asks for the file each time it is wanted: it is never kept. */
export function useExportSubmissions() {
  const client = useClient();
  return useMutation({ mutationFn: (formId: string) => client.exportSubmissions(formId) });
}

export function useForgetSender() {
  const client = useClient();
  const cache = useQueryClient();
  const changed = useSubmissionsChanged();
  return useMutation({
    mutationFn: (email: string) => client.forgetSender(email),
    onSuccess: () => {
      changed();
      // Their contact went with what they sent.
      void cache.invalidateQueries({ queryKey: keys.contacts });
    },
  });
}

/** The people who wrote to the site. What was on screen stays while the next search is on its way. */
export function useContacts(query: ContactListQuery = {}) {
  const client = useClient();
  return useQuery({ queryKey: keys.contactList(query), queryFn: () => whole(query, (asked) => client.listContacts(asked)), placeholderData: (previous) => previous });
}

/** What the search finds of the people who wrote to the site as it is typed: a few contacts. */
export function useFoundContacts(words: string, isWanted: boolean) {
  const client = useClient();
  const query: ContactListQuery = { search: words, limit: FOUND_AT_MOST };
  return useQuery({ queryKey: keys.contactList(query), queryFn: () => client.listContacts(query), enabled: isWanted && words !== '', placeholderData: (previous) => previous });
}

/** One list of contacts per query, asked for together: the columns of the board. */
export function useContactLists(queries: readonly ContactListQuery[]) {
  const client = useClient();
  return useQueries({
    queries: queries.map((query) => ({ queryKey: keys.contactList(query), queryFn: () => client.listContacts(query), placeholderData: (previous: Page<Contact> | undefined) => previous })),
  });
}

/**
 * Puts a contact in another stage. It stays pending until the lists have been asked for again,
 * so the board can show the card where it was put for as long as the lists still say otherwise.
 */
export function useMoveContact() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ contact, stage }: { contact: Contact; stage: string }) => client.updateContact(contact.id, { stage, expectedRevision: contact.revision }),
    onSettled: () => cache.invalidateQueries({ queryKey: keys.contacts }),
  });
}

export function useDeals(query: DealListQuery = {}) {
  const client = useClient();
  return useQuery({ queryKey: keys.dealList(query), queryFn: () => whole(query, (asked) => client.listDeals(asked)), placeholderData: (previous) => previous });
}

/** One list of deals per query, asked for together: the columns of the board. */
export function useDealLists(queries: readonly DealListQuery[]) {
  const client = useClient();
  return useQueries({ queries: queries.map((query) => ({ queryKey: keys.dealList(query), queryFn: () => client.listDeals(query) })) });
}

/** Every deal of each stage, read to the end, asked for together: the won deals a monthly target is measured by. */
export function useWholeDealLists(stages: readonly string[]) {
  const client = useClient();
  return useQueries({
    queries: stages.map((stage) => {
      const query: DealListQuery = { stage, limit: MOST };
      return { queryKey: keys.dealList(query), queryFn: () => whole(query, (asked) => client.listDeals(asked)) };
    }),
  });
}

/** How many likes each entry of a type has, by translation group. Asked only for a type that takes likes. */
export function useLikeCounts(typeId: string, isWanted: boolean) {
  const client = useClient();
  return useQuery({ queryKey: keys.likeCounts(typeId), queryFn: () => client.getLikeCounts(typeId), enabled: isWanted });
}

/** The most liked entries of the site, most first. With `since`, only what was liked since then. */
export function useMostLiked(since?: string, isWanted = true) {
  const client = useClient();
  return useQuery({ queryKey: keys.mostLiked(since), queryFn: () => client.listMostLiked({ limit: 10, ...(since !== undefined && { since }) }), enabled: isWanted });
}

export function useForecast() {
  const client = useClient();
  return useQuery({ queryKey: keys.forecast, queryFn: () => client.getForecast() });
}

/** What every change to a deal does afterwards. It is awaited, so a change stays pending until the lists are fresh. */
function useDealsChanged() {
  const cache = useQueryClient();
  return () => cache.invalidateQueries({ queryKey: keys.deals });
}

export function useCreateDeal() {
  const client = useClient();
  return useMutation({ mutationFn: (input: NewDeal) => client.createDeal(input), onSettled: useDealsChanged() });
}

export function useUpdateDeal() {
  const client = useClient();
  return useMutation({ mutationFn: ({ id, changes }: { id: string; changes: DealChanges }) => client.updateDeal(id, changes), onSettled: useDealsChanged() });
}

export function useDeleteDeal() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.deleteDeal(id), onSettled: useDealsChanged() });
}

/** How the site's email is sent. Owners only. */
export function useEmailSettings() {
  const client = useClient();
  return useQuery({ queryKey: keys.emailSettings, queryFn: () => client.getEmailSettings() });
}

export function useSaveEmailSettings() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (changes: EmailSettingsChanges) => client.saveEmailSettings(changes), onSuccess: (saved) => cache.setQueryData(keys.emailSettings, saved), onError: () => cache.invalidateQueries({ queryKey: keys.emailSettings }) });
}

export function useSendTestEmail() {
  const client = useClient();
  return useMutation({ mutationFn: () => client.sendTestEmail() });
}

/** How the signed-in person's Home is laid out, and the layout the team starts from. */
export function useHomeLayouts() {
  const client = useClient();
  return useQuery({ queryKey: keys.homeLayouts, queryFn: () => client.getHomeLayouts() });
}

/** Saves the person's own layout of Home. A refusal asks for the layouts again, so the next save is made after the newest. */
export function useSaveMyHomeLayout() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (changes: HomeLayoutChanges) => client.saveMyHomeLayout(changes), onSuccess: (saved) => cache.setQueryData(keys.homeLayouts, saved), onError: () => cache.invalidateQueries({ queryKey: keys.homeLayouts }) });
}

/** Saves the layout of Home the team starts from. Owners only. */
export function useSaveSiteHomeLayout() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (changes: HomeLayoutChanges) => client.saveSiteHomeLayout(changes), onSuccess: (saved) => cache.setQueryData(keys.homeLayouts, saved), onError: () => cache.invalidateQueries({ queryKey: keys.homeLayouts }) });
}

/** The site's basics. Owners only. */
export function useGeneralSettings() {
  const client = useClient();
  return useQuery({ queryKey: keys.generalSettings, queryFn: () => client.getGeneralSettings() });
}

export function useSaveGeneralSettings() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (changes: GeneralSettingsChanges) => client.saveGeneralSettings(changes), onSuccess: (saved) => cache.setQueryData(keys.generalSettings, saved), onError: () => cache.invalidateQueries({ queryKey: keys.generalSettings }) });
}

/** How the site's forms are guarded. Owners only. */
export function useFormsSettings() {
  const client = useClient();
  return useQuery({ queryKey: keys.formsSettings, queryFn: () => client.getFormsSettings() });
}

export function useSaveFormsSettings() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (changes: FormsSettingsChanges) => client.saveFormsSettings(changes), onSuccess: (saved) => cache.setQueryData(keys.formsSettings, saved), onError: () => cache.invalidateQueries({ queryKey: keys.formsSettings }) });
}

export function useTestFormsSettings() {
  const client = useClient();
  return useMutation({ mutationFn: () => client.testFormsSettings() });
}

/** The services the site can be connected to, and which are. Owners only. */
export function useAccounts() {
  const client = useClient();
  return useQuery({ queryKey: keys.accounts, queryFn: () => client.listAccounts() });
}

/** Starts connecting a service: answers with where the browser goes to sign in there. */
export function useStartAccount() {
  const client = useClient();
  return useMutation({ mutationFn: (provider: string) => client.startAccount(provider) });
}

/** Each of these answers with one service as it is now, which takes its place in the list. */
function useAccountChange<T>(change: (client: ReturnType<typeof useClient>, input: T) => Promise<AccountInfo>) {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (input: T) => change(client, input),
    onSuccess: (account) => cache.setQueryData<AccountInfo[]>(keys.accounts, (list) => list?.map((item) => (item.provider === account.provider ? account : item))),
    onSettled: () => cache.invalidateQueries({ queryKey: keys.accounts }),
  });
}

/** Finishes a sign-in with what the browser came back with. */
export function useFinishAccount() {
  return useAccountChange((client, returned: Readonly<Record<string, string>>) => client.finishAccount(returned));
}

export function useConnectAccountWithKey() {
  return useAccountChange((client, { provider, key }: { provider: string; key: string }) => client.connectAccountWithKey(provider, key));
}

export function useDisconnectAccount() {
  return useAccountChange((client, provider: string) => client.disconnectAccount(provider));
}

/** Where the site's uploads are kept. Owners only. */
export function useStorageSettings() {
  const client = useClient();
  return useQuery({ queryKey: keys.storageSettings, queryFn: () => client.getStorageSettings() });
}

export function useSaveStorageSettings() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (changes: StorageSettingsChanges) => client.saveStorageSettings(changes),
    onSuccess: (saved) => {
      cache.setQueryData(keys.storageSettings, saved);
      // Whether the site takes uploads may have changed with it.
      void cache.invalidateQueries({ queryKey: keys.images });
    },
    // Refused, perhaps because another owner saved first: what is saved now is asked for.
    onError: () => cache.invalidateQueries({ queryKey: keys.storageSettings }),
  });
}

export function useTestStorage() {
  const client = useClient();
  return useMutation({ mutationFn: () => client.testStorage() });
}

/** The stages a contact moves through. */
export function usePipeline() {
  const client = useClient();
  return useQuery({ queryKey: keys.pipeline, queryFn: () => client.getPipeline() });
}

export function useSavePipeline() {
  const client = useClient();
  return useMutation({ mutationFn: (changes: PipelineChanges) => client.savePipeline(changes), onSettled: useContactsChanged() });
}

/** The fields this site adds to its contacts and deals. */
export function useCustomFields() {
  const client = useClient();
  return useQuery({ queryKey: keys.customFields, queryFn: () => client.getCustomFields() });
}

export function useSaveCustomFields() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (changes: CustomFieldsChanges) => client.saveCustomFields(changes), onSuccess: (saved) => cache.setQueryData(keys.customFields, saved) });
}

/** Who a contact can be given to. */
export function useTeam() {
  const client = useClient();
  return useQuery({ queryKey: keys.team, queryFn: () => client.listTeam() });
}

export function useContact(id: string) {
  const client = useClient();
  return useQuery({ queryKey: keys.contact(id), queryFn: () => client.getContact(id) });
}

export function useContactTimeline(id: string) {
  const client = useClient();
  return useQuery({ queryKey: keys.contactTimeline(id), queryFn: () => client.contactTimeline(id) });
}

/** What every change to a contact does afterwards: the lists, the contact and its timeline are asked for again. */
function useContactsChanged() {
  const cache = useQueryClient();
  return () => void cache.invalidateQueries({ queryKey: keys.contacts });
}

export function useCreateContact() {
  const client = useClient();
  return useMutation({ mutationFn: (input: NewContact) => client.createContact(input), onSuccess: useContactsChanged() });
}

/** How many rows of a file go in one request: few enough that each is answered soon. */
const IMPORT_PART = 50;

/**
 * Adds the contacts of a file, a part at a time, and answers with what became of all its rows.
 * A problem is given by the row's place in the whole file. If a part fails, the parts before it
 * are in, and the lists are read again all the same.
 */
export function useImportContacts() {
  const client = useClient();
  const changed = useContactsChanged();
  return useMutation({
    mutationFn: async (rows: readonly ContactImportRow[]): Promise<ContactImportReport> => {
      const whole = { added: 0, filled: 0, unchanged: 0, problems: [] as { row: number; message: string }[] };
      for (let start = 0; start < rows.length; start += IMPORT_PART) {
        const part = await client.importContacts(rows.slice(start, start + IMPORT_PART));
        whole.added += part.added;
        whole.filled += part.filled;
        whole.unchanged += part.unchanged;
        whole.problems.push(...part.problems.map((problem) => ({ ...problem, row: problem.row + start })));
      }
      return whole;
    },
    onSettled: changed,
  });
}

export function useUpdateContact() {
  const client = useClient();
  return useMutation({ mutationFn: ({ id, changes }: { id: string; changes: ContactChanges }) => client.updateContact(id, changes), onSettled: useContactsChanged() });
}

export function useEraseContact() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.eraseContact(id),
    onSuccess: (_, id) => {
      cache.removeQueries({ queryKey: keys.contact(id) });
      cache.removeQueries({ queryKey: keys.contactTimeline(id) });
      void cache.invalidateQueries({ queryKey: keys.contactList({}).slice(0, 2) });
      // What they sent went with them.
      void cache.invalidateQueries({ queryKey: keys.submissions });
    },
  });
}

export function useAddContactNote() {
  const client = useClient();
  return useMutation({ mutationFn: ({ id, text }: { id: string; text: string }) => client.addContactNote(id, text), onSuccess: useContactsChanged() });
}

export function useDeleteContactNote() {
  const client = useClient();
  return useMutation({ mutationFn: ({ id, noteId }: { id: string; noteId: string }) => client.deleteContactNote(id, noteId), onSuccess: useContactsChanged() });
}

/** Asks for the file each time it is wanted: it is never kept. */
export function useExportContact() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.exportContact(id) });
}

export function usePreviewEntry() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.previewEntry(id) });
}

/** How long a link for the page beside the form is used before a new one is asked for. A link lasts an hour. */
const PREVIEW_REFRESH = 30 * 60_000;

/**
 * What an entry's page address is made from, as one string: its language, its slug, and the fields
 * its type's address patterns name (as `[path]` in `/listings/[path]`). It changes only when a save
 * could move the page, or give it an address where it had none.
 */
export function addressOf(type: Pick<ContentTypeDef, 'urlPattern' | 'localizedUrlPatterns' | 'fields'>, entry: Pick<Entry, 'locale' | 'slug' | 'data'>): string {
  const patterns = [type.urlPattern, ...Object.values(type.localizedUrlPatterns ?? {})].filter((pattern) => pattern !== undefined);
  const names = [...new Set(patterns.flatMap((pattern) => [...pattern.matchAll(/\[([^\]]+)\]/g)].map((match) => match[1] ?? '')))].sort();
  const values = names.map((name) => {
    const field = type.fields.find((candidate) => candidate.key === name);
    const value = field ? entry.data[field.id] : undefined;
    return typeof value === 'string' ? value : '';
  });
  return JSON.stringify([entry.locale, entry.slug, ...values]);
}

/**
 * A link to the entry's page for the frame beside its form, asked for again well before it runs
 * out. `address` is what the page's address is made from (see `addressOf`): a new link is asked
 * for when a save could move the page, not after every save.
 */
export function usePagePreview(id: string | undefined, address: string | undefined) {
  const client = useClient();
  return useQuery({
    queryKey: ['page-preview', id, address] as const,
    queryFn: () => client.previewEntry(id ?? ''),
    enabled: id !== undefined,
    // The link in use stays while the next is on its way, so the page is never taken away over a save.
    placeholderData: (previous) => previous,
    staleTime: PREVIEW_REFRESH,
    refetchInterval: PREVIEW_REFRESH,
    retry: false,
  });
}

export function usePeople() {
  const client = useClient();
  return useQuery({ queryKey: keys.people, queryFn: () => client.listPeople() });
}

/** What every change to who can sign in does afterwards: read the list again. */
function usePeopleChanged() {
  const cache = useQueryClient();
  return () => void cache.invalidateQueries({ queryKey: keys.people });
}

export function useInvitePerson() {
  const client = useClient();
  return useMutation({ mutationFn: (person: NewPerson) => client.invitePerson(person), onSuccess: usePeopleChanged() });
}

export function useChangePersonRole() {
  const client = useClient();
  return useMutation({ mutationFn: ({ id, role }: { id: string; role: Role }) => client.changePersonRole(id, role), onSuccess: usePeopleChanged() });
}

export function useRenamePerson() {
  const cache = useQueryClient();
  const client = useClient();
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => client.renamePerson(id, name),
    onSuccess: () => {
      void cache.invalidateQueries({ queryKey: keys.people });
      // Someone renamed may be the person signed in.
      void cache.invalidateQueries({ queryKey: keys.session });
      void cache.invalidateQueries({ queryKey: keys.profile });
    },
  });
}

export function useProfile() {
  const client = useClient();
  return useQuery({ queryKey: keys.profile, queryFn: () => client.getProfile() });
}

/** What every change to the person's own profile does afterwards: show it here, in the frame and on People. */
function useProfileChanged() {
  const cache = useQueryClient();
  return (profile: Profile) => {
    cache.setQueryData(keys.profile, profile);
    cache.setQueryData(keys.session, profile);
    void cache.invalidateQueries({ queryKey: keys.people });
  };
}

export function useSaveProfile() {
  const client = useClient();
  return useMutation({ mutationFn: (changes: ProfileChanges) => client.saveProfile(changes), onSuccess: useProfileChanged() });
}

export function useAskEmailChange() {
  const client = useClient();
  return useMutation({ mutationFn: (email: string) => client.askEmailChange(email) });
}

export function useConfirmEmailChange() {
  const client = useClient();
  return useMutation({ mutationFn: (token: string) => client.confirmEmailChange(token), onSuccess: useProfileChanged() });
}

export function useRemovePerson() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.removePerson(id), onSuccess: usePeopleChanged() });
}

export function useTokens() {
  const client = useClient();
  return useQuery({ queryKey: keys.tokens, queryFn: () => client.listTokens() });
}

/** What every change to the access tokens does afterwards: read the list again. */
function useTokensChanged() {
  const cache = useQueryClient();
  return () => void cache.invalidateQueries({ queryKey: keys.tokens });
}

export function useCreateToken() {
  const client = useClient();
  return useMutation({ mutationFn: (token: NewAccessToken) => client.createToken(token), onSuccess: useTokensChanged() });
}

/** The apps connected to the site. */
export function useConnections() {
  const client = useClient();
  return useQuery({ queryKey: keys.connections, queryFn: () => client.listConnections() });
}

export function useDisconnect() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({ mutationFn: (id: string) => client.disconnect(id), onSuccess: () => void cache.invalidateQueries({ queryKey: keys.connections }) });
}

/** What an app asked for, read once: asking again would not change it. */
export function useAskedConnection(query: string, isEnabled: boolean) {
  const client = useClient();
  return useQuery({ queryKey: keys.askedConnection(query), queryFn: () => client.askedConnection(query), enabled: isEnabled, retry: false, staleTime: Infinity });
}

export function useAnswerConnection(query: string) {
  const client = useClient();
  return useMutation({ mutationFn: (answer: ConnectionAnswer) => client.answerConnection(query, answer) });
}

export function useRevokeToken() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.revokeToken(id), onSuccess: useTokensChanged() });
}

/** Every plugin this site can use. Only owners may ask: anyone else passes `enabled: false`. */
export function usePlugins(enabled = true) {
  const client = useClient();
  return useQuery({ queryKey: keys.plugins, queryFn: () => client.listPlugins(), enabled });
}

/** The running plugins that add to the editor. Asked once someone is signed in. */
export function usePluginEditorList(isSignedIn: boolean) {
  const client = useClient();
  return useQuery({ queryKey: keys.pluginEditors, queryFn: () => client.listPluginEditors(), enabled: isSignedIn });
}

export function useSetPluginEnabled() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ name, enabled }: { name: string; enabled: boolean }) => client.setPluginEnabled(name, enabled),
    // A plugin switched on can bring field types and checks with it, so what was read before may be out of date.
    onSuccess: () => void cache.invalidateQueries(),
  });
}

export function usePluginSettings(name: string) {
  const client = useClient();
  return useQuery({ queryKey: keys.pluginSettings(name), queryFn: () => client.getPluginSettings(name) });
}

export function useSavePluginSettings(name: string) {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (values: EntryData) => client.savePluginSettings(name, values),
    onSuccess: (saved) => cache.setQueryData(keys.pluginSettings(name), saved),
  });
}

/** Saves or removes one of a plugin's keys or passwords. */
export function useSetPluginSecret(name: string) {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: string | null }) => client.setPluginSecret(name, key, value),
    onSuccess: (saved) => cache.setQueryData(keys.pluginSettings(name), saved),
  });
}

/** What a plugin was asked to do, newest first. Asked for each time it is looked at: it changes by itself. */
export function usePluginTasks(name: string, enabled: boolean) {
  const client = useClient();
  return useQuery({ queryKey: keys.pluginTasks(name), queryFn: () => client.listPluginTasks(name), enabled, refetchOnMount: 'always' });
}

export function useRetryPluginTask(name: string) {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => client.retryPluginTask(name, id),
    onSettled: () => cache.invalidateQueries({ queryKey: keys.pluginTasks(name) }),
  });
}

/** The signed-in person's own passkeys. Asked for only while their window is open. */
export function usePasskeys() {
  const client = useClient();
  return useQuery({ queryKey: keys.passkeys, queryFn: () => client.listPasskeys() });
}

function usePasskeysChanged() {
  const cache = useQueryClient();
  return () => void cache.invalidateQueries({ queryKey: keys.passkeys });
}

export function useAddPasskey() {
  const client = useClient();
  return useMutation({ mutationFn: (name: string) => client.addPasskey(name), onSuccess: usePasskeysChanged() });
}

export function useRemovePasskey() {
  const client = useClient();
  return useMutation({ mutationFn: (id: string) => client.removePasskey(id), onSuccess: usePasskeysChanged() });
}

export function useRequestSignInLink() {
  const client = useClient();
  return useMutation({ mutationFn: ({ email, next }: { readonly email: string; readonly next?: string | undefined }) => client.requestSignInLink(email, next) });
}

export function useSignInWithPasskey() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: () => client.signInWithPasskey(),
    onSuccess: (user) => cache.setQueryData(keys.session, user),
  });
}

/** Makes the first owner with the site's setup code; they are signed in when it is done. */
export function useSetUpSite() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (owner: SiteOwner) => client.setUpSite(owner),
    onSuccess: (user) => cache.setQueryData(keys.session, user),
  });
}

/** Signs an owner in with the site's setup code, while the site sends no email. */
export function useSignInWithSetupCode() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: (owner: Omit<SiteOwner, 'name'>) => client.signInWithSetupCode(owner),
    onSuccess: (user) => cache.setQueryData(keys.session, user),
  });
}

export function useSignOut() {
  const client = useClient();
  const cache = useQueryClient();
  return useMutation({
    mutationFn: () => client.signOut(),
    // Nothing the last person loaded may be shown to the next.
    onSuccess: () => {
      cache.clear();
      cache.setQueryData(keys.session, null);
    },
  });
}
