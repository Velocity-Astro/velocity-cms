import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  detailHelpClass,
  detailIconClass,
  detailLabelVariants,
  detailListClass,
  detailRowVariants,
  detailValueVariants,
  type DetailListVariants,
} from './DetailList.variants.js';

export interface DetailItem {
  readonly id: string;
  /** What the value is, such as "Received". */
  readonly label: string;
  /** The value: words, or a link or a tag. Plain text keeps its line breaks in the stacked layout. */
  readonly value: ReactNode;
  /** A Lucide icon before the label. Decoration only: the label carries the meaning. */
  readonly icon?: LucideIcon;
  /** A sentence under the value about what it means. */
  readonly help?: string;
}

export interface DetailListProps extends DetailListVariants {
  /** Names the list for screen readers, where no heading above it does. */
  readonly label?: string;
  readonly items: readonly DetailItem[];
}

/**
 * Facts about one thing, each under its label, in a frame: the details of an image, what a visitor
 * sent. `columns` puts each label beside its value; `stacked` puts it above, for longer values.
 */
export function DetailList({ label, items, layout }: DetailListProps) {
  return (
    <dl className={detailListClass} {...(label !== undefined && { 'aria-label': label })}>
      {items.map(({ id, label: name, value, icon: Icon, help }) => (
        <div key={id} className={detailRowVariants({ layout })}>
          <dt className={detailLabelVariants({ layout })}>
            {Icon !== undefined && <Icon aria-hidden size={16} className={detailIconClass} />}
            {name}
          </dt>
          <dd className={detailValueVariants({ layout })}>
            {value}
            {help !== undefined && <span className={detailHelpClass}>{help}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
