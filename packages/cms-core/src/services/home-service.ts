import type { AccessControl, Actor } from '../access.js';
import { ConflictError, ForbiddenError, ValidationError, type ValidationIssue } from '../errors.js';
import type { EventBus } from '../events.js';
import type { HomeLayoutChanges, HomeLayouts, HomeWidgetPlace, HomeWidgetSize, SavedHomeLayout } from '../model.js';
import type { SettingsStore } from '../ports.js';

/** Every width a widget of Home can have. */
export const HOME_WIDGET_SIZES: readonly HomeWidgetSize[] = ['third', 'half', 'twoThirds', 'full'];
/** The most widgets one layout names. Home has a dozen of its own; plugins add a few each. */
export const MAX_HOME_WIDGETS = 100;
/** A widget's id: the CMS's own (`recent`) or a plugin's (`analytics/visitors`). */
const WIDGET_ID = /^[a-z][a-z0-9-]{0,39}(\/[a-z][a-z0-9-]{0,39})?$/;

/** Where the team's layout is kept, and where each person's is. */
const SITE = 'home';
const personArea = (id: string) => `home:${id}`;

/**
 * How the editor's Home is laid out: each person's own layout, and the one the team starts from.
 * A layout names widgets by id, in order, with a width and whether each is hidden. The service
 * does not know which widgets there are (plugins add theirs in the editor), so it keeps the ids it
 * is given and the editor leaves out any it no longer has. Nothing here is personal data or
 * content: it is how one screen of the editor is arranged.
 */
export class HomeService {
  constructor(
    private readonly store: SettingsStore,
    private readonly access: AccessControl,
    private readonly events: EventBus,
  ) {}

  /** The signed-in person's layout and the site's. For people only: an agent or a plugin has no Home. */
  async layouts(actor: Actor): Promise<HomeLayouts> {
    requirePerson(actor);
    const [mine, site] = await Promise.all([this.#read(personArea(actor.id)), this.#read(SITE)]);
    return { mine, site, canSetDefault: this.access.can(actor, 'settings:manage') && actor.demo !== true };
  }

  /** Saves the person's own layout; `null` widgets follow the site's again. */
  async saveMine(actor: Actor, changes: HomeLayoutChanges): Promise<HomeLayouts> {
    requirePerson(actor);
    await this.#save(personArea(actor.id), changes);
    await this.events.emit('home.saved', { scope: 'mine', actor });
    return this.layouts(actor);
  }

  /** Saves the layout the team starts from, and goes back to; `null` widgets for the CMS's own order. Owners only. */
  async saveSite(actor: Actor, changes: HomeLayoutChanges): Promise<HomeLayouts> {
    requirePerson(actor);
    this.access.require(actor, 'settings:manage');
    // Everyone who opens a demo shares its people: one visitor must not change what the next starts from.
    this.access.requireReal(actor, "the team's Home layout");
    await this.#save(SITE, changes);
    await this.events.emit('home.saved', { scope: 'site', actor });
    return this.layouts(actor);
  }

  async #read(area: string): Promise<SavedHomeLayout> {
    const kept = await this.store.get(area);
    if (kept === null) return { widgets: null, revision: 0 };
    const value = kept.value as { widgets?: unknown };
    // What was kept is read again as if it were sent: a layout kept by an older version, or changed by hand, is never trusted.
    const widgets = Array.isArray(value.widgets) && checkWidgets(value.widgets).length === 0 ? (value.widgets as HomeWidgetPlace[]) : null;
    return { widgets, revision: kept.revision };
  }

  async #save(area: string, changes: HomeLayoutChanges): Promise<void> {
    if (changes.widgets !== null) {
      const issues = checkWidgets(changes.widgets);
      if (issues.length > 0) throw new ValidationError('This layout of Home needs another look.', issues);
    }
    const kept = await this.store.get(area);
    const revision = kept?.revision ?? 0;
    if (revision !== changes.expectedRevision) throw new ConflictError('Home was laid out again somewhere else. Reload it and try again.');
    const widgets = changes.widgets === null ? null : changes.widgets.map(({ id, size, hidden }) => ({ id, size, hidden }));
    await this.store.save(area, { widgets }, revision + 1, kept === null ? null : revision);
  }
}

function requirePerson(actor: Actor): void {
  if (actor.kind !== 'user') throw new ForbiddenError(`Home is laid out by the people who open the editor, not by a ${actor.kind}.`);
}

/** What is wrong with a list of widgets, each problem at the widget it is about. */
function checkWidgets(widgets: readonly unknown[]): ValidationIssue[] {
  if (widgets.length > MAX_HOME_WIDGETS) return [{ path: ['widgets'], message: `A layout names ${MAX_HOME_WIDGETS} widgets at most.` }];
  const issues: ValidationIssue[] = [];
  const seen = new Set<string>();
  widgets.forEach((widget, index) => {
    const one = (typeof widget === 'object' && widget !== null ? widget : {}) as Partial<Record<keyof HomeWidgetPlace, unknown>>;
    if (typeof one.id !== 'string' || !WIDGET_ID.test(one.id)) issues.push({ path: ['widgets', index, 'id'], message: 'Name a widget by its id, such as "recent" or "analytics/visitors".' });
    else if (seen.has(one.id)) issues.push({ path: ['widgets', index, 'id'], message: `"${one.id}" is named twice. Name each widget once.` });
    else seen.add(one.id);
    if (typeof one.size !== 'string' || !HOME_WIDGET_SIZES.includes(one.size as HomeWidgetSize)) issues.push({ path: ['widgets', index, 'size'], message: `Give a width of ${HOME_WIDGET_SIZES.join(', ')}.` });
    if (typeof one.hidden !== 'boolean') issues.push({ path: ['widgets', index, 'hidden'], message: 'Say whether the widget is hidden, as true or false.' });
  });
  return issues;
}
