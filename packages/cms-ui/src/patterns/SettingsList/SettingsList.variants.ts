/** Rows in one frame, split by hairlines: keys, connections, things that are on or off. */
export const settingsListClass = 'flex min-w-0 flex-col divide-y divide-border rounded-lg border border-border bg-background-elevated';
export const settingsRowClass = 'flex min-w-0 flex-col gap-3 px-4 py-3';
export const settingsRowLineClass = 'flex min-h-8 min-w-0 flex-wrap items-center gap-x-3 gap-y-2';
export const settingsRowIconClass = 'flex shrink-0 text-foreground-subtle';
export const settingsRowIconSize = 16;
export const settingsRowLabelClass = 'flex min-w-0 flex-1 items-center gap-1 text-sm font-medium text-foreground';
export const settingsRowLabelTextClass = 'min-w-0 break-words';
export const settingsRowMetaClass = 'text-sm text-foreground-muted';
/** What stands at the end of the row: a state, a switch, a button, a menu. It wraps under the label rather than leave the panel. */
export const settingsRowEndClass = 'ml-auto flex shrink-0 flex-wrap items-center justify-end gap-2';
