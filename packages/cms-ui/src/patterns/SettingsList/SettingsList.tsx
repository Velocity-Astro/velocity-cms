import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  settingsListClass,
  settingsRowClass,
  settingsRowEndClass,
  settingsRowIconClass,
  settingsRowIconSize,
  settingsRowLabelClass,
  settingsRowLabelTextClass,
  settingsRowLineClass,
  settingsRowMetaClass,
} from './SettingsList.variants.js';

export interface SettingsListProps {
  /** Names the list for screen readers, where its section's heading does not. */
  readonly label?: string;
  readonly children: ReactNode;
}

/** Rows in one frame, split by hairlines. Each is a `SettingsRow`. */
export function SettingsList({ label, children }: SettingsListProps) {
  return (
    <div role="list" {...(label !== undefined && { 'aria-label': label })} className={settingsListClass}>
      {children}
    </div>
  );
}

export interface SettingsRowProps {
  /** What the row is: "Webhook signing secret". */
  readonly label: string;
  /** A Lucide icon before the label, for what kind of thing it is. Decoration only. */
  readonly icon?: LucideIcon;
  /** An `InfoTip` beside the label. */
  readonly tip?: ReactNode;
  /** A few words after the label, quieter: "None, the site draws one". */
  readonly meta?: string;
  /** What stands at the end: a `Tag`, a `Switch`, a `Button`, a `Menu`. */
  readonly end?: ReactNode;
  /** What opens under the line, across the whole row: a field to type a key in, an address to copy. */
  readonly children?: ReactNode;
}

/** One row of a `SettingsList`: what it is on the left, its state or its action on the right, and room under it for more. */
export function SettingsRow({ label, icon: Icon, tip, meta, end, children }: SettingsRowProps) {
  return (
    <div role="listitem" className={settingsRowClass}>
      <div className={settingsRowLineClass}>
        {Icon !== undefined && (
          <span className={settingsRowIconClass}>
            <Icon aria-hidden size={settingsRowIconSize} />
          </span>
        )}
        <span className={settingsRowLabelClass}>
          <span className={settingsRowLabelTextClass}>{label}</span>
          {tip}
          {meta !== undefined && <span className={settingsRowMetaClass}>{meta}</span>}
        </span>
        {end !== undefined && <span className={settingsRowEndClass}>{end}</span>}
      </div>
      {children}
    </div>
  );
}
