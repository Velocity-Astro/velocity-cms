import { ChevronDown, ChevronRight } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';
import { Button as AriaButton } from 'react-aria-components';
import { useFieldHelp } from '../InfoTip/index.js';
import {
  fieldsetBodyClass,
  fieldsetChevronClass,
  fieldsetDescriptionClass,
  fieldsetIconSize,
  fieldsetLegendRowClass,
  fieldsetLegendVariants,
  fieldsetSummaryClass,
  fieldsetToggleClass,
  fieldsetVariants,
} from './Fieldset.variants.js';

export interface FieldsetProps {
  /** What the fields inside have in common, such as "Address". Read out before each of them. */
  readonly legend: string;
  /** Help for the whole set. */
  readonly description?: string;
  /**
   * Set where the name is already in view just above, such as the heading of a row that opens.
   * The legend is still read out, and the set is drawn without its frame.
   */
  readonly isLegendHidden?: boolean;
  /**
   * Set inside something that already has a frame, such as an open section of a page: the set is a
   * line with its name on it instead of a box, so there is no box in a box.
   */
  readonly isFlat?: boolean;
  /**
   * Set to let the set close to its name, for fields seldom changed, such as how a section looks.
   * Its name is then a button that opens and closes it. Closed, its fields are kept but not shown.
   */
  readonly isCollapsible?: boolean;
  /** Whether a set that closes is open, when its owner keeps that. */
  readonly isOpen?: boolean;
  /** Whether a set that closes starts open, when it keeps that itself. Closed if left out. */
  readonly defaultOpen?: boolean;
  readonly onOpenChange?: (isOpen: boolean) => void;
  /** What is set inside, in a few words, shown beside the name while the set is closed: "Bold, blue". */
  readonly summary?: string;
  /** The fields. */
  readonly children?: ReactNode;
}

/** Several fields that belong together, under one name. */
export function Fieldset({
  legend,
  description,
  isLegendHidden = false,
  isFlat = false,
  isCollapsible = false,
  isOpen: given,
  defaultOpen = false,
  onOpenChange,
  summary,
  children,
}: FieldsetProps) {
  const help = useFieldHelp(legend, description);
  const nameId = useId();
  const bodyId = useId();
  const [kept, setKept] = useState(defaultOpen);
  const isOpen = !isCollapsible || (given ?? kept);
  const toggle = () => {
    const next = !isOpen;
    setKept(next);
    onOpenChange?.(next);
  };
  const name = <span id={nameId}>{legend}</span>;
  return (
    // Named by its name alone: the summary beside it is for a set that is closed, not part of its name.
    <fieldset aria-labelledby={nameId} className={fieldsetVariants({ frame: isLegendHidden ? 'none' : isFlat ? 'line' : 'box' })}>
      <legend className={fieldsetLegendVariants({ hidden: isLegendHidden })}>
        {isCollapsible && !isLegendHidden ? (
          <AriaButton
            className={fieldsetToggleClass}
            aria-label={!isOpen && summary !== undefined ? `${legend}, ${summary}` : legend}
            aria-expanded={isOpen}
            aria-controls={bodyId}
            onPress={toggle}
          >
            {isOpen ? <ChevronDown aria-hidden size={fieldsetIconSize} className={fieldsetChevronClass} /> : <ChevronRight aria-hidden size={fieldsetIconSize} className={fieldsetChevronClass} />}
            {name}
            {!isOpen && summary !== undefined && (
              <span className={fieldsetSummaryClass}>{summary}</span>
            )}
          </AriaButton>
        ) : help.tip === null ? (
          name
        ) : (
          <span className={fieldsetLegendRowClass}>
            {name}
            {help.tip}
          </span>
        )}
      </legend>
      {isCollapsible ? (
        <div id={bodyId} hidden={!isOpen} className={fieldsetBodyClass}>
          {help.below !== undefined && <p className={fieldsetDescriptionClass}>{help.below}</p>}
          {children}
        </div>
      ) : (
        <>
          {help.below !== undefined && <p className={fieldsetDescriptionClass}>{help.below}</p>}
          {children}
        </>
      )}
    </fieldset>
  );
}
