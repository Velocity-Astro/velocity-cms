import { useId, type ReactNode } from 'react';
import { groupActionsClass, groupBodyClass, groupClass, groupDescriptionClass, groupHeaderClass, groupHeadingClass, groupTitleClass } from './Group.variants.js';

export interface GroupProps {
  /** What the things inside have in common, such as "Details" or "Who is told". A level 3 heading that names the group. */
  readonly title: string;
  /** One sentence under the title. */
  readonly description?: string;
  /** What stands at the end of the heading: a small button or a count. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/**
 * A titled part of a panel: one of the few groups a side panel or a long card is split into, each
 * under a small heading, so a reader finds their way without reading every line.
 */
export function Group({ title, description, actions, children }: GroupProps) {
  const titleId = useId();
  return (
    <section className={groupClass} aria-labelledby={titleId}>
      <div className={groupHeaderClass}>
        <div className={groupHeadingClass}>
          <h3 id={titleId} className={groupTitleClass}>
            {title}
          </h3>
          {description !== undefined && <p className={groupDescriptionClass}>{description}</p>}
        </div>
        {actions !== undefined && <div className={groupActionsClass}>{actions}</div>}
      </div>
      <div className={groupBodyClass}>{children}</div>
    </section>
  );
}
