import type { ReactNode } from 'react';
import {
  timelineBodyClass,
  timelineClass,
  timelineContentClass,
  timelineDotVariants,
  timelineHeadingClass,
  timelineItemClass,
  timelineLineClass,
  timelineRailClass,
  type TimelineMarker,
} from './Timeline.variants.js';

export interface TimelineItem {
  readonly id: string;
  /** When and by whom, with any tags: the small line at the top of the moment. */
  readonly heading: ReactNode;
  /** What happened, and what can be done with it. */
  readonly children?: ReactNode;
  /** `current` marks where things stand now with the editor's orange. */
  readonly marker?: TimelineMarker;
}

export interface TimelineProps {
  /** Names the list for screen readers. */
  readonly label: string;
  /** Newest first, as a person reads back through what happened. */
  readonly items: readonly TimelineItem[];
}

/** Moments one after another down a rail: the saves of an entry, what happened with a contact. */
export function Timeline({ label, items }: TimelineProps) {
  return (
    <ol className={timelineClass} aria-label={label}>
      {items.map((item) => (
        <li key={item.id} className={timelineItemClass}>
          <span aria-hidden="true" className={timelineRailClass}>
            <span className={timelineDotVariants({ marker: item.marker })} />
            <span className={timelineLineClass} />
          </span>
          <div className={timelineContentClass}>
            <div className={timelineHeadingClass}>{item.heading}</div>
            {item.children !== undefined && <div className={timelineBodyClass}>{item.children}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
