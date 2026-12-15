import { statusDotVariants, statusItemClass, statusLabelClass, statusListClass, statusValueClass, type StatusTone } from './StatusList.variants.js';

export interface StatusItem {
  readonly id: string;
  /** What it is about, in a few words: "Orders from Polar". */
  readonly label: string;
  /** Where it stands, in a few words: "Receiving, 70 so far". The words carry the meaning, not the colour. */
  readonly value: string;
  readonly tone?: StatusTone;
}

export interface StatusListProps {
  /** Names the list for screen readers: "Status". */
  readonly label: string;
  readonly items: readonly StatusItem[];
}

/** How a few things stand at a glance, a coloured dot and a few words each: the top of a settings panel. */
export function StatusList({ label, items }: StatusListProps) {
  return (
    <ul aria-label={label} className={statusListClass}>
      {items.map((item) => (
        <li key={item.id} className={statusItemClass}>
          <span className={statusLabelClass}>
            <span aria-hidden className={statusDotVariants({ tone: item.tone })} />
            {item.label}
          </span>
          <span className={statusValueClass}>{item.value}</span>
        </li>
      ))}
    </ul>
  );
}
