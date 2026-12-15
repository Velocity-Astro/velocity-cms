import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Input, Label, Text, TextField as AriaTextField } from 'react-aria-components';
import { Button } from '../Button/index.js';
import { fieldDescriptionClass, fieldHiddenLabelClass, fieldLabelClass } from '../field.js';
import { LabelWithTip, useFieldHelp } from '../InfoTip/index.js';
import { copyFieldClass, copyFieldInputVariants, copyFieldRowClass, type CopyFieldVariants } from './CopyField.variants.js';

/** How long the button says the value was copied, in milliseconds. */
const COPIED_FOR_MS = 2000;

export interface CopyFieldProps {
  /** Names the value: "Webhook address". Read out even when it is hidden. */
  readonly label: string;
  readonly isLabelHidden?: boolean;
  /** What is copied, shown whole in the field and cut short with an ellipsis where it is long. */
  readonly value: string;
  /** The button's words: "Copy". */
  readonly copyLabel: string;
  /** What the button says for a moment once it has copied: "Copied". */
  readonly copiedLabel: string;
  /** Help, under the field or behind a tip inside `FieldHelp`. */
  readonly description?: string;
  /** `code` for a snippet or an address a person pastes somewhere else. */
  readonly look?: CopyFieldVariants['look'];
}

/** A value to take elsewhere, such as an address to give another service: shown read-only, with a button that copies it. */
export function CopyField({ label, isLabelHidden = false, value, copyLabel, copiedLabel, description, look }: CopyFieldProps) {
  const help = useFieldHelp(label, description);
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_FOR_MS);
    return () => clearTimeout(timer);
  }, [isCopied]);
  const copy = () => {
    void navigator.clipboard?.writeText(value).then(
      () => setCopied(true),
      () => undefined,
    );
  };
  return (
    <AriaTextField className={copyFieldClass} value={value} isReadOnly>
      <LabelWithTip tip={help.tip}>
        <Label className={isLabelHidden ? fieldHiddenLabelClass : fieldLabelClass}>{label}</Label>
      </LabelWithTip>
      <div className={copyFieldRowClass}>
        <Input className={copyFieldInputVariants({ look })} />
        <Button variant="secondary" size="sm" icon={isCopied ? Check : Copy} onPress={copy}>
          {isCopied ? copiedLabel : copyLabel}
        </Button>
      </div>
      {help.below !== undefined && (
        <Text slot="description" className={fieldDescriptionClass}>
          {help.below}
        </Text>
      )}
    </AriaTextField>
  );
}
