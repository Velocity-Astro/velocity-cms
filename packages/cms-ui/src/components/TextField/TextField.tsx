import { FieldError, Input, Label, Text, TextField as AriaTextField } from 'react-aria-components';
import { fieldDescriptionClass, fieldErrorClass, fieldHiddenLabelClass, fieldLabelClass, fieldRequiredMarkClass } from '../field.js';
import { LabelWithTip, useFieldHelp } from '../InfoTip/index.js';
import { inputClass, textFieldVariants, type TextFieldVariants } from './TextField.variants.js';

export interface TextFieldProps extends TextFieldVariants {
  /** Always given. It is read out even when it is not shown. */
  readonly label: string;
  /**
   * Keeps the label for screen readers only. For a row of a `Repeater`, whose own label is in
   * view above the rows; anywhere else a field shows its label.
   */
  readonly isLabelHidden?: boolean;
  /** Help that stays visible under the field. */
  readonly description?: string;
  /** What is wrong and how to fix it. Setting it marks the field invalid. */
  readonly errorMessage?: string;
  readonly value?: string;
  readonly defaultValue?: string;
  readonly onChange?: (value: string) => void;
  readonly name?: string;
  readonly type?: 'text' | 'email' | 'url' | 'password' | 'search' | 'tel';
  readonly placeholder?: string;
  readonly autoComplete?: string;
  readonly isRequired?: boolean;
  readonly isDisabled?: boolean;
  readonly isReadOnly?: boolean;
  /** Takes focus when it appears. For the one field of a small panel, and nowhere else. */
  readonly autoFocus?: boolean;
}

/** One line of text, with its label, help and error. */
export function TextField({
  label,
  isLabelHidden = false,
  description,
  errorMessage,
  value,
  defaultValue,
  onChange,
  name,
  type = 'text',
  placeholder,
  autoComplete,
  isRequired = false,
  isDisabled = false,
  isReadOnly = false,
  autoFocus = false,
  width,
}: TextFieldProps) {
  const help = useFieldHelp(label, description);
  return (
    <AriaTextField
      className={textFieldVariants({ width })}
      type={type}
      isRequired={isRequired}
      isDisabled={isDisabled}
      isReadOnly={isReadOnly}
      isInvalid={errorMessage !== undefined}
      autoFocus={autoFocus}
      {...(value !== undefined && { value })}
      {...(defaultValue !== undefined && { defaultValue })}
      {...(onChange && { onChange })}
      {...(name !== undefined && { name })}
      {...(autoComplete !== undefined && { autoComplete })}
    >
      <LabelWithTip tip={help.tip}>
        <Label className={isLabelHidden ? fieldHiddenLabelClass : fieldLabelClass}>
          {label}
          {isRequired && (
            <span aria-hidden className={fieldRequiredMarkClass}>
              {' *'}
            </span>
          )}
        </Label>
      </LabelWithTip>
      <Input className={inputClass} {...(placeholder !== undefined && { placeholder })} />
      {help.below !== undefined && (
        <Text slot="description" className={fieldDescriptionClass}>
          {help.below}
        </Text>
      )}
      <FieldError className={fieldErrorClass}>{errorMessage}</FieldError>
    </AriaTextField>
  );
}
