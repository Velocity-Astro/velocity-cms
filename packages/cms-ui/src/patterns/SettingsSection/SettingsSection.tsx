import { useId, type ReactNode } from 'react';
import {
  settingsSectionActionClass,
  settingsSectionBodyClass,
  settingsSectionCaptionClass,
  settingsSectionClass,
  settingsSectionHeadClass,
  settingsSectionTextClass,
  settingsSectionTitleClass,
  settingsStackClass,
} from './SettingsSection.variants.js';

export interface SettingsSectionProps {
  /** A few words: "Keys", "Search results". */
  readonly title: string;
  /** At most one short line under the title. Anything longer belongs behind an `InfoTip`. */
  readonly caption?: string;
  /** Something to press beside the title, such as a link to the service's own settings. */
  readonly action?: ReactNode;
  readonly children: ReactNode;
}

/** One group of a panel of settings: a short heading, at most one line under it, and the settings. */
export function SettingsSection({ title, caption, action, children }: SettingsSectionProps) {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={settingsSectionClass}>
      <div className={settingsSectionHeadClass}>
        <div className={settingsSectionTextClass}>
          <h3 id={titleId} className={settingsSectionTitleClass}>
            {title}
          </h3>
          {caption !== undefined && <p className={settingsSectionCaptionClass}>{caption}</p>}
        </div>
        {action !== undefined && <div className={settingsSectionActionClass}>{action}</div>}
      </div>
      <div className={settingsSectionBodyClass}>{children}</div>
    </section>
  );
}

/** The sections of a panel, one after another, with the same room between each. */
export function SettingsStack({ children }: { readonly children: ReactNode }) {
  return <div className={settingsStackClass}>{children}</div>;
}
