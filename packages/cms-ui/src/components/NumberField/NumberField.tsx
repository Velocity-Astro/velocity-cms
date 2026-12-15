import { FieldError, Input, Label, NumberField as AriaNumberField, Text } from 'react-aria-components';
import { fieldDescriptionClass, fieldErrorClass, fieldHiddenLabelClass, fieldLabelClass, fieldRequiredMarkClass } from '../field.js';
import { LabelWithTip, useFieldHelp } from '../InfoTip/index.js';
import { numberFieldVariants, numberInputClass, type NumberFieldVariants } from './NumberField.variants.js';

export interface NumberFieldProps extends NumberFieldVariants {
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
  /** The number, or `null` when the field is empty. */
  readonly value?: number | null;
  readonly defaultValue?: number;
  /** Called when the person leaves the field or presses Enter, with `null` when it is empty. */
  readonly onChange?: (value: number | null) => void;
  readonly minValue?: number;
  readonly maxValue?: number;
  /** Whole numbers only. */
  readonly isInteger?: boolean;
  readonly name?: string;
  readonly isRequired?: boolean;
  readonly isDisabled?: boolean;
  readonly isReadOnly?: boolean;
}

/** A number, written in the person's own format, with its label, help and error. */
export function NumberField({
  label,
  isLabelHidden = false,
  description,
  errorMessage,
  value,
  defaultValue,
  onChange,
  minValue,
  maxValue,
  isInteger = false,
  name,
  isRequired = false,
  isDisabled = false,
  isReadOnly = false,
  width,
}: NumberFieldProps) {
  const help = useFieldHelp(label, description);
  return (
    <AriaNumberField
      className={numberFieldVariants({ width })}
      isRequired={isRequired}
      isDisabled={isDisabled}
      isReadOnly={isReadOnly}
      isInvalid={errorMessage !== undefined}
      formatOptions={isInteger ? { maximumFractionDigits: 0 } : { maximumFractionDigits: 6 }}
      {...(value !== undefined && { value: value ?? Number.NaN })}
      {...(defaultValue !== undefined && { defaultValue })}
      {...(onChange && { onChange: (next) => onChange(Number.isNaN(next) ? null : next) })}
      {...(minValue !== undefined && { minValue })}
      {...(maxValue !== undefined && { maxValue })}
      {...(name !== undefined && { name })}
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
      <Input className={numberInputClass} />
      {help.below !== undefined && (
        <Text slot="description" className={fieldDescriptionClass}>
          {help.below}
        </Text>
      )}
      <FieldError className={fieldErrorClass}>{errorMessage}</FieldError>
    </AriaNumberField>
  );
}
