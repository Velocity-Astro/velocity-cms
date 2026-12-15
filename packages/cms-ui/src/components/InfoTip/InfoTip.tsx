import { Info } from 'lucide-react';
import { createContext, useContext, type ReactNode } from 'react';
import { Button as AriaButton, ButtonContext, Dialog, DialogContext, DialogTrigger, Heading, HeadingContext, Popover, PopoverContext, Provider, TextContext } from 'react-aria-components';
import {
  infoTipButtonClass,
  infoTipDialogClass,
  infoTipIconSize,
  infoTipOffset,
  infoTipPopoverClass,
  infoTipRowClass,
  infoTipStepsClass,
  infoTipTextClass,
  infoTipTitleClass,
} from './InfoTip.variants.js';

export interface InfoTipProps {
  /** Names the button for everyone, such as "About Webhook signing secret". */
  readonly label: string;
  /** A heading over the help, such as "Where to find it". Leave out for a few words. */
  readonly title?: string;
  /** The help itself, as text. */
  readonly content?: string;
  /** Steps to follow, in order. Shown as a numbered list under the text. */
  readonly steps?: readonly string[];
  /** Something to press inside the tip, such as a `Link` to the service. */
  readonly action?: ReactNode;
}

/**
 * Help that waits beside a label until someone asks for it: a small button that opens a panel
 * with a few sentences, or steps to follow. It opens on a press, so the help can hold a link,
 * and it is the same with a keyboard, a pointer and a finger.
 */
export function InfoTip({ label, title, content, steps, action }: InfoTipProps) {
  // It may sit inside a field, whose own button, popover and words must not become the tip's.
  return (
    <Provider
      values={[
        [ButtonContext, null],
        [PopoverContext, null],
        [DialogContext, null],
        [HeadingContext, null],
        [TextContext, null],
      ]}
    >
      <DialogTrigger>
        <AriaButton className={infoTipButtonClass} aria-label={label}>
          <Info aria-hidden size={infoTipIconSize} />
        </AriaButton>
        <Popover placement="bottom start" offset={infoTipOffset} className={infoTipPopoverClass}>
          <Dialog aria-label={title ?? label} className={infoTipDialogClass}>
            {title !== undefined && (
              <Heading slot="title" className={infoTipTitleClass}>
                {title}
              </Heading>
            )}
            {content !== undefined && <p className={infoTipTextClass}>{content}</p>}
            {steps !== undefined && steps.length > 0 && (
              <ol className={infoTipStepsClass}>
                {steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            )}
            {action}
          </Dialog>
        </Popover>
      </DialogTrigger>
    </Provider>
  );
}

/** How the fields inside a `FieldHelp` name the button of their tip, from their label. */
const FieldHelpContext = createContext<((label: string) => string) | null>(null);

export interface FieldHelpProps {
  /** Names a field's tip from its label, such as `(label) => \`About ${label}\``. */
  readonly tipLabel: (label: string) => string;
  readonly children: ReactNode;
}

/**
 * Inside it, a field's help waits behind an `InfoTip` beside its label instead of standing
 * under it. For a panel of settings, where a sentence under every field buries the fields.
 */
export function FieldHelp({ tipLabel, children }: FieldHelpProps) {
  return <FieldHelpContext.Provider value={tipLabel}>{children}</FieldHelpContext.Provider>;
}

/**
 * For a field of this package: its help as a tip beside the label, when it sits inside a
 * `FieldHelp`, or as the words under it (`below`) everywhere else.
 */
export function useFieldHelp(label: string, help: string | undefined): { readonly tip: ReactNode; readonly below: string | undefined } {
  const tipLabel = useContext(FieldHelpContext);
  if (help === undefined || help === '') return { tip: null, below: undefined };
  if (tipLabel === null) return { tip: null, below: help };
  return {
    tip: <InfoTip label={tipLabel(label)} content={help} />,
    below: undefined,
  };
}

/** A field's label with its tip beside it. With no tip, the label alone, as it always was. */
export function LabelWithTip({ tip, children }: { readonly tip: ReactNode; readonly children: ReactNode }) {
  if (tip === null) return children;
  return (
    <div className={infoTipRowClass}>
      {children}
      {tip}
    </div>
  );
}
