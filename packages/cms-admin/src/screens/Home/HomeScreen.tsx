import { BarChart, Button, Card, EmptyState, Grid, Inline, Link, PageBody, SiteWindow, Stack, Stat, Switch, Table, Tag, Text, Welcome, WidgetBoard, toast, type TableColumn, type TableRow, type WidgetBoardItem } from '@velocity-astro/cms-ui';
import { HOME_SLUG, takesSlugPath, type ContentTypeDef, type Entry, type HomeWidgetPlace, type HomeWidgetSize } from '@velocity-astro/cms-core';
import { useState, type ReactNode } from 'react';
import { ArrowRight, ExternalLink, Inbox, MousePointer2, Shapes, SlidersHorizontal } from 'lucide-react';
import { useGo } from '../../app/use-go.js';
import { paths } from '../../app/paths.js';
import { ErrorState, LoadingState } from '../../app/RequestState.js';
import { useContentTypes, useEntriesOfTypes, useForecast, useForms, useHomeLayouts, useMostLiked, usePipeline, usePluginEditorList, useSaveMyHomeLayout, useSaveSiteHomeLayout, useSession, useSubmissionCountsOf, useSubmissionLists } from '../../client/queries.js';
import { entryState, entryTitle, groupTranslations, localized, type EntryState } from '../../lib/content.js';
import { dayPart } from '../../lib/day-part.js';
import { openSite } from '../../lib/open-site.js';
import { arrangeHome, moveWidget, sameLayout, type OfferedWidget } from '../../lib/home-layout.js';
import { relativeTime } from '../../lib/relative-time.js';
import { useMoney, useStageName } from '../Contacts/pipeline.js';
import { FollowUps } from './FollowUps.js';
import { PluginBoundary } from '../../plugins/PluginBoundary.js';
import type { PlacedHomeCard } from '../../plugins/plugin-editor.js';
import { usePluginExtensions } from '../../plugins/plugin-editor.js';
import { useLocale, useMessages } from '../../messages/messages-context.js';

/** How each state is coloured. The words come from the messages. */
const STATE_TONE = { draft: 'neutral', scheduled: 'info', published: 'success', unpublishedChanges: 'warning' } as const satisfies Record<
  EntryState,
  string
>;

/** As many entries of each type as one request may carry. */
const PAGE = 200;
/** How many of the latest changes are listed. */
const RECENT = 8;
/** How many days of submissions the chart shows, today last. */
const DAYS = 14;
/** How many days back the most liked are counted from. */
const LIKED_DAYS = 30;

export interface HomeScreenProps {
  readonly siteName: string;
}

interface Listed {
  readonly type: ContentTypeDef;
  readonly entry: Entry;
  readonly updatedAt: string;
}

/** One widget Home can show: where it goes and how wide it starts, what it is called and what it draws. */
interface HomeWidget extends OfferedWidget {
  readonly label: string;
  /** Where people find it when they choose what Home shows. */
  readonly group: string;
  readonly content: ReactNode;
}

/** Home while someone arranges it: the widgets as they will be, and whether they go back to following the team's layout. */
interface Arranging {
  readonly places: readonly HomeWidgetPlace[];
  readonly followsTeam: boolean;
}

/** Where the editor opens: what is waiting, then widgets each person arranges (how the content and what came in stand, and what changed last). */
export function HomeScreen({ siteName }: HomeScreenProps) {
  const messages = useMessages();
  const locale = useLocale();
  const go = useGo();
  const session = useSession();
  const { homeCards } = usePluginExtensions();
  const editors = usePluginEditorList(session.data !== undefined && session.data !== null);
  const types = useContentTypes();
  const lists = useEntriesOfTypes((types.data ?? []).map((type) => ({ type: type.key, limit: PAGE })));
  const layouts = useHomeLayouts();
  const saveMine = useSaveMyHomeLayout();
  const saveSite = useSaveSiteHomeLayout();
  const [arranging, setArranging] = useState<Arranging | null>(null);
  // What visitors send, and the deals made of it, are for owners and editors.
  const readsContacts = session.data !== undefined && session.data !== null && session.data.role !== 'author';

  if (types.isPending) return <LoadingState />;
  if (types.isError) return <ErrorState error={types.error} onRetry={() => void types.refetch()} />;
  if (types.data.length === 0) {
    return <EmptyState icon={Shapes} title={messages.contentList.noTypesTitle} description={messages.contentList.noTypesDescription} />;
  }

  const failed = lists.find((list) => list.isError);
  const pending = lists.some((list) => list.isPending);

  // An entry in two languages counts once, as it does in its list.
  const byType = types.data.map((type, index) => ({
    type,
    listed: groupTranslations(lists[index]?.data?.items ?? [], locale).map(({ primary, versions }) => ({
      type,
      entry: primary,
      updatedAt: versions.reduce((latest, version) => (version.updatedAt > latest ? version.updatedAt : latest), primary.updatedAt),
    })),
  }));
  const all: Listed[] = byType.flatMap(({ listed }) => listed);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  const count = (shown: (state: EntryState) => boolean) => all.filter(({ entry }) => shown(entryState(entry))).length;
  const newest = [...all].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0));
  const recent = newest.slice(0, RECENT);
  // A single page is its type's one entry, and is called what the type is.
  const titleOf = ({ type, entry }: Listed) => (type.kind === 'single' ? localized(type.label, locale) : (entryTitle(type, entry.data) ?? messages.contentList.untitled));

  // What is waiting for someone: drafts, and changes not on the site yet. The latest is where to carry on.
  const isWaiting = (state: EntryState) => state === 'draft' || state === 'unpublishedChanges';
  const waiting = count(isWaiting);
  const carryOn = newest.find(({ entry }) => isWaiting(entryState(entry)));
  // The page at the top of the site: what most people come to the editor to change.
  const home = all.find(({ type, entry }) => takesSlugPath(type) && entry.slug === HOME_SLUG);
  const isCounted = !failed && !pending;
  const homePublished = home?.entry.published?.at;

  const columns: TableColumn[] = [
    { id: 'title', label: messages.contentList.columnTitle },
    { id: 'type', label: messages.home.columnType, isSecondary: true },
    { id: 'status', label: messages.contentList.columnStatus },
    { id: 'updated', label: messages.contentList.columnUpdated, isSecondary: true },
  ];
  const rows: TableRow[] = recent.map((listed) => {
    const state = entryState(listed.entry);
    return {
      id: listed.entry.id,
      cells: {
        title: <Text weight="semibold">{titleOf(listed)}</Text>,
        type: <Text tone="secondary">{localized(listed.type.label, locale)}</Text>,
        status: <Tag tone={STATE_TONE[state]}>{messages.status[state]}</Tag>,
        updated: (
          <Text size="sm" tone="muted">
            {relativeTime(listed.updatedAt, locale)}
          </Text>
        ),
      },
    };
  });
  const typeOf = new Map(recent.map(({ type, entry }) => [entry.id, type.key]));
  // The kinds of content with more than one entry, largest first: what the site is made of.
  const collections = byType.filter(({ type }) => type.kind !== 'single' && type.inSettings !== true).sort((a, b) => b.listed.length - a.listed.length);

  // Every widget this person may see, in Home's own order. A plugin's card goes under its plugin's name.
  const pluginName = (plugin: string) => {
    const label = editors.data?.find((editor) => editor.name === plugin)?.label;
    return label === undefined ? plugin : localized(label, locale);
  };
  const widgets: HomeWidget[] = [
    {
      id: 'content',
      label: messages.home.contentWidget,
      group: messages.home.groupContent,
      size: 'full',
      sizes: ['twoThirds', 'full'],
      content: (
        <Grid columns={3} gap={4}>
          <Stat label={messages.home.published} value={number(count((state) => state === 'published' || state === 'unpublishedChanges'))} detail={messages.home.publishedDetail} />
          <Stat label={messages.home.drafts} value={number(count((state) => state === 'draft'))} detail={messages.home.draftsDetail} />
          <Stat label={messages.home.changed} value={number(count((state) => state === 'unpublishedChanges'))} detail={messages.home.changedDetail} />
        </Grid>
      ),
    },
    // What plugins put on Home, such as the site's visitors. Each keeps its own fault to itself.
    ...homeCards.map(
      (card): HomeWidget => ({
        id: `${card.plugin}/${card.id}`,
        label: card.label ?? pluginName(card.plugin),
        group: pluginName(card.plugin),
        size: card.size === 'half' ? 'half' : 'full',
        sizes: ['half', 'full'],
        content: <PluginCard card={card} />,
      }),
    ),
    {
      id: 'by-type',
      label: messages.home.byTypeTitle,
      group: messages.home.groupContent,
      size: 'half',
      sizes: ['third', 'half', 'full'],
      content: (
        <Card title={messages.home.byTypeTitle} description={messages.home.byTypeHelp}>
          {collections.length === 0 ? (
            <Text size="sm" tone="muted">
              {messages.home.byTypeEmpty}
            </Text>
          ) : (
            <BarChart
              label={messages.home.byTypeTitle}
              layout="rows"
              bars={collections.map(({ type, listed }) => ({
                id: type.id,
                label: localized(type.label, locale),
                value: listed.length,
                valueText: messages.contentList.description(listed.length),
              }))}
            />
          )}
        </Card>
      ),
    },
    ...(readsContacts ? [{ id: 'submissions', label: messages.home.submissionsTitle, group: messages.home.groupForms, size: 'half', sizes: ['third', 'half', 'full'], content: <SubmissionsByDay /> } satisfies HomeWidget] : []),
    {
      id: 'recent',
      label: messages.home.recentTitle,
      group: messages.home.groupContent,
      size: 'twoThirds',
      sizes: ['twoThirds', 'full'],
      content: (
        <Card title={messages.home.recentTitle} isFlush>
          {rows.length === 0 ? (
            <EmptyState icon={Inbox} title={messages.home.recentEmpty} description={messages.home.recentEmptyDescription} />
          ) : (
            <Table label={messages.home.recentTitle} columns={columns} rows={rows} frame="none" onRowAction={(id) => go(paths.entry(typeOf.get(id) ?? '', id))} />
          )}
        </Card>
      ),
    },
    ...(readsContacts
      ? ([
          { id: 'inbox', label: messages.home.inboxTitle, group: messages.home.groupForms, size: 'third', sizes: ['third', 'half'], content: <InboxCard /> },
          ...(session.data ? [{ id: 'follow-ups', label: messages.home.followUpsTitle, group: messages.home.groupForms, size: 'third', sizes: ['third', 'half'], content: <FollowUps userId={session.data.id} /> } satisfies HomeWidget] : []),
          { id: 'pipeline', label: messages.home.pipelineTitle, group: messages.home.groupForms, size: 'third', sizes: ['third', 'half'], content: <PipelineCard /> },
        ] satisfies HomeWidget[])
      : []),
    ...(types.data.some((type) => type.likes !== undefined)
      ? [{ id: 'liked', label: messages.home.likedTitle, group: messages.home.groupContent, size: 'twoThirds', sizes: ['half', 'twoThirds', 'full'], content: <MostLiked listed={all} /> } satisfies HomeWidget]
      : []),
  ];
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));

  // A person's own layout, else the team's, else Home's own order. Home is not lost when the layouts cannot be read.
  const mine = layouts.data?.mine;
  const team = layouts.data?.site;
  const saved = arrangeHome(widgets, mine?.widgets ?? team?.widgets ?? null);
  const places = arranging?.places ?? saved;
  const shown = places.filter((place) => !place.hidden);
  const hiddenCount = places.length - shown.length;
  const isBusy = saveMine.isPending || saveSite.isPending;

  const change = (next: readonly HomeWidgetPlace[]) => setArranging({ places: next, followsTeam: false });
  const set = (id: string, changes: Partial<HomeWidgetPlace>) => change(places.map((place) => (place.id === id ? { ...place, ...changes } : place)));
  const finish = (title: string) => {
    setArranging(null);
    toast({ title, tone: 'success' });
  };
  const refused = (error: unknown) => toast({ title: messages.home.notSaved, description: error instanceof Error ? error.message : String(error), tone: 'danger' });
  const done = () => {
    if (arranging === null || layouts.data === undefined) return setArranging(null);
    const keep = arranging.followsTeam ? null : [...arranging.places];
    // Nothing changed: nothing is saved, and someone who follows the team's layout goes on following it.
    if (keep !== null && sameLayout(keep, saved)) return setArranging(null);
    if (keep === null && layouts.data.mine.widgets === null) return setArranging(null);
    saveMine.mutate({ widgets: keep, expectedRevision: layouts.data.mine.revision }, { onSuccess: () => finish(messages.home.saved), onError: refused });
  };
  const makeTeamLayout = () => {
    if (arranging === null || layouts.data === undefined) return;
    const { mine: own } = layouts.data;
    saveSite.mutate(
      { widgets: [...arranging.places], expectedRevision: layouts.data.site.revision },
      {
        // Whoever set the team's layout follows it from now on, as everyone who resets does.
        onSuccess: () => (own.widgets === null ? finish(messages.home.savedForTeam) : saveMine.mutate({ widgets: null, expectedRevision: own.revision }, { onSuccess: () => finish(messages.home.savedForTeam), onError: refused })),
        onError: refused,
      },
    );
  };

  const items: WidgetBoardItem[] = shown.flatMap((place) => {
    const widget = byId.get(place.id);
    return widget === undefined ? [] : [{ id: place.id, label: widget.label, size: place.size, sizes: widget.sizes, content: widget.content }];
  });
  const groups = [...new Set(places.map((place) => byId.get(place.id)?.group ?? ''))].map((group) => ({ group, places: places.filter((place) => byId.get(place.id)?.group === group) }));

  const panel = (
    <Stack gap={4}>
      <Card
        title={messages.home.customizeTitle}
        description={messages.home.customizeHelp}
        footer={
          <Inline gap={2} justify="end">
            <Button variant="ghost" onPress={() => setArranging(null)} isDisabled={isBusy}>
              {messages.home.cancel}
            </Button>
            <Button onPress={done} isPending={saveMine.isPending && !saveSite.isPending}>
              {messages.home.done}
            </Button>
          </Inline>
        }
      >
        <Stack gap={5}>
          <Text size="sm" tone="muted">
            {messages.home.widgetsHelp}
          </Text>
          {groups.map(({ group, places: inGroup }) => (
            <Stack key={group} gap={2}>
              <Text size="sm" weight="semibold">
                {group}
              </Text>
              {inGroup.map((place) => (
                <Switch key={place.id} label={byId.get(place.id)?.label ?? place.id} isSelected={!place.hidden} onChange={(isShown) => set(place.id, { hidden: !isShown })} />
              ))}
            </Stack>
          ))}
          <Button variant="secondary" onPress={() => setArranging({ places: arrangeHome(widgets, team?.widgets ?? null), followsTeam: true })} isDisabled={isBusy}>
            {messages.home.resetToTeam}
          </Button>
        </Stack>
      </Card>
      {layouts.data?.canSetDefault === true && (
        <Card title={messages.home.teamTitle} description={messages.home.teamHelp}>
          <Button variant="secondary" onPress={makeTeamLayout} isPending={saveSite.isPending} isDisabled={isBusy && !saveSite.isPending}>
            {messages.home.useForTeam}
          </Button>
        </Card>
      )}
    </Stack>
  );

  return (
    <>
      {/* Home has no header in the bar: it opens on this greeting and the person's name, the one large line of the editor; what is waiting is the smaller line under it. */}
      <Welcome
        eyebrow={new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
        title={session.data ? messages.home.greeting[dayPart()] : messages.app.home}
        {...(session.data && { name: session.data.name })}
        description={isCounted ? messages.home.waiting(waiting, siteName) : messages.home.description(siteName)}
        actions={
          <>
            {carryOn && (
              <Button icon={ArrowRight} onPress={() => go(paths.entry(carryOn.type.key, carryOn.entry.id))}>
                {messages.home.carryOn(titleOf(carryOn))}
              </Button>
            )}
            {home && (
              <Button variant={carryOn ? 'secondary' : 'primary'} icon={MousePointer2} onPress={() => go(paths.visualEntry(home.type.key, home.entry.id))}>
                {messages.home.editHome}
              </Button>
            )}
            <Button variant="ghost" icon={ExternalLink} onPress={() => openSite()}>
              {messages.home.viewSite}
            </Button>
          </>
        }
        aside={
          <SiteWindow
            address={window.location.host}
            src="/"
            title={messages.home.siteWindowTitle(siteName)}
            label={home ? messages.home.editHomeShort : messages.home.openSite}
            {...(homePublished !== undefined && { meta: messages.home.publishedWhen(relativeTime(homePublished, locale)) })}
            onPress={() => (home ? go(paths.visualEntry(home.type.key, home.entry.id)) : openSite())}
          />
        }
      />
      <PageBody>
        <Stack gap={6}>
          {failed && <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />}
          {!failed && (pending || layouts.isPending) && <LoadingState shape="summary" />}
          {isCounted && !layouts.isPending && (
            <>
              {arranging === null && (
                <Inline justify="between" gap={2}>
                  <Text size="sm" tone="muted">
                    {hiddenCount > 0 ? messages.home.hiddenCount(hiddenCount) : ''}
                  </Text>
                  <Button variant="ghost" icon={SlidersHorizontal} onPress={() => setArranging({ places: saved, followsTeam: false })}>
                    {messages.home.customize}
                  </Button>
                </Inline>
              )}
              <WidgetBoard
                label={messages.home.boardLabel}
                items={items}
                isEditing={arranging !== null}
                panel={panel}
                panelLabel={messages.home.widgetsLabel}
                labels={{
                  width: messages.home.widgetWidth,
                  sizes: messages.home.widgetSizes,
                  earlier: messages.home.widgetEarlier,
                  later: messages.home.widgetLater,
                  hide: messages.home.widgetHide,
                  empty: messages.home.widgetEmpty,
                }}
                onMove={(id, index) => change(moveWidget(places, id, index))}
                onResize={(id, size: HomeWidgetSize) => set(id, { size })}
                onHide={(id) => set(id, { hidden: true })}
              />
            </>
          )}
        </Stack>
      </PageBody>
    </>
  );
}

/**
 * What visitors liked most in the last month, each leading to its entry. Only for a site with a
 * type that takes likes. An entry the lists do not hold (in the trash, or of an archived type) is left out.
 */
function MostLiked({ listed }: { readonly listed: readonly Listed[] }) {
  const messages = useMessages();
  const locale = useLocale();
  // From the start of a day, so the question stays the same all day and is asked once.
  const today = new Date();
  const since = new Date(today.getFullYear(), today.getMonth(), today.getDate() - LIKED_DAYS).toISOString();
  const liked = useMostLiked(since);
  const byGroup = new Map(listed.map((one) => [`${one.type.id}/${one.entry.translationGroup}`, one]));
  const shown = (liked.data ?? []).flatMap((one) => {
    const found = byGroup.get(`${one.typeId}/${one.entry}`);
    return found ? [{ ...found, count: one.count }] : [];
  });
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  return (
    <Card title={messages.home.likedTitle} description={shown.length === 0 && liked.isSuccess ? messages.home.likedEmpty : messages.home.likedHelp}>
      {liked.isPending && <LoadingState shape="summary" />}
      {liked.isError && <ErrorState error={liked.error} onRetry={() => void liked.refetch()} />}
      {liked.isSuccess && shown.length > 0 && (
        <Stack gap={2}>
          {shown.map(({ type, entry, count }) => (
            <Inline key={entry.id} justify="between" gap={2}>
              <Link href={paths.entry(type.key, entry.id)}>{entryTitle(type, entry.data) ?? messages.contentList.untitled}</Link>
              <Tag>{messages.home.likedCount(count, number(count))}</Tag>
            </Inline>
          ))}
        </Stack>
      )}
    </Card>
  );
}

/** A day as `2026-11-21`, by this browser's calendar. */
const dayKey = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;

/**
 * How many people wrote in each day of the last two weeks, today last. Spam is
 * left out. It reads only when each submission came, and keeps nothing of what they said.
 */
function SubmissionsByDay() {
  const messages = useMessages();
  const locale = useLocale();
  const forms = useForms();
  const lists = useSubmissionLists((forms.data ?? []).map((form) => form.id), forms.isSuccess);
  const failed = forms.isError ? forms : lists.find((list) => list.isError);

  const today = new Date();
  const days = Array.from({ length: DAYS }, (_, back) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - (DAYS - 1 - back)));
  const perDay = new Map<string, number>(days.map((day) => [dayKey(day), 0]));
  for (const submission of lists.flatMap((list) => list.data?.items ?? [])) {
    if (submission.status === 'spam') continue;
    const key = dayKey(new Date(submission.createdAt));
    const sofar = perDay.get(key);
    if (sofar !== undefined) perDay.set(key, sofar + 1);
  }
  const total = [...perDay.values()].reduce((sum, one) => sum + one, 0);
  const dayName = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
  const dayFull = new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <Card title={messages.home.submissionsTitle} description={messages.home.submissionsHelp(total)} actions={<Link href={paths.forms}>{messages.home.allForms}</Link>}>
      {failed ? (
        <ErrorState error={failed.error ?? new Error(messages.app.somethingWentWrong)} onRetry={() => void failed.refetch()} />
      ) : forms.isPending || lists.some((list) => list.isPending) ? (
        <LoadingState shape="summary" />
      ) : (
        <BarChart
          // Home spends its one orange on the greeting, so today is not set apart here.
          label={messages.home.submissionsTitle}
          bars={days.map((day) => {
            const key = dayKey(day);
            const one = perDay.get(key) ?? 0;
            return { id: key, label: dayName.format(day), value: one, valueText: messages.home.submissionsOn(dayFull.format(day), one) };
          })}
        />
      )}
    </Card>
  );
}

/**
 * What came in from visitors: the forms with something new. It shows nothing if they could not be
 * asked for: Home is not lost over it.
 */
function InboxCard() {
  const messages = useMessages();
  const locale = useLocale();
  const forms = useForms();
  const counts = useSubmissionCountsOf((forms.data ?? []).map((form) => form.id));
  if (!forms.isSuccess || !counts.every((one) => one.isSuccess)) return null;
  const withNew = forms.data.map((form, index) => ({ form, fresh: counts[index]?.data?.new ?? 0 })).filter(({ fresh }) => fresh > 0);
  const fresh = withNew.reduce((sum, { fresh: one }) => sum + one, 0);
  const number = (value: number) => new Intl.NumberFormat(locale).format(value);
  return (
    <Card title={messages.home.inboxTitle} description={withNew.length === 0 ? messages.home.inboxEmpty : messages.home.inboxNew(number(fresh))} actions={<Link href={paths.forms}>{messages.home.allForms}</Link>}>
      {withNew.length === 0 ? undefined : (
        <Stack gap={2}>
          {withNew.map(({ form, fresh: one }) => (
            <Inline key={form.id} justify="between" gap={2}>
              <Link href={paths.form(form.id)}>{localized(form.label, locale)}</Link>
              <Tag tone="info">{messages.forms.newCount(one)}</Tag>
            </Inline>
          ))}
        </Stack>
      )}
    </Card>
  );
}

/** What came in may be worth: the pipeline's open deals by stage. Nothing while there are none, or they could not be asked for. */
function PipelineCard() {
  const messages = useMessages();
  const forecast = useForecast();
  const pipeline = usePipeline();
  const stageName = useStageName();
  const money = useMoney(pipeline.data?.currency ?? forecast.data?.currency);
  if (!forecast.isSuccess || !pipeline.isSuccess || !forecast.data.stages.some((stage) => stage.count > 0)) return null;
  const openStages = forecast.data.stages.flatMap((total) => {
    const stage = pipeline.data.stages.find((candidate) => candidate.id === total.stage);
    return stage?.kind === 'open' ? [{ stage, total }] : [];
  });
  return (
    <Card title={messages.home.pipelineTitle} description={messages.home.pipelineDetail(money(forecast.data.open), money(forecast.data.weighted))} actions={<Link href={paths.deals}>{messages.app.deals}</Link>}>
      <BarChart label={messages.home.pipelineTitle} layout="rows" bars={openStages.map(({ stage, total }) => ({ id: stage.id, label: stageName(stage), value: total.value, valueText: money(total.value) }))} />
    </Card>
  );
}

/** A plugin's card, which keeps its own fault to itself. */
function PluginCard({ card }: { card: PlacedHomeCard }) {
  return (
    <PluginBoundary>
      <card.Component />
    </PluginBoundary>
  );
}
