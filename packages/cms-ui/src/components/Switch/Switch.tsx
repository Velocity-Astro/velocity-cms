import { useId } from 'react';
import { Switch as AriaSwitch } from 'react-aria-components';
import { LabelWithTip, useFieldHelp } from '../InfoTip/index.js';
import { switchClass, switchDescriptionClass, switchFieldClass, switchHiddenLabelClass, switchThumbClass, switchTrackClass } from './Switch.variants.js';

export interface SwitchProps {
  /** Names the setting, not the state: "Show on homepage". */
  readonly label: string;
  /** A sentence under the label on what turning it on does. Read out after the label. */
  readonly description?: string;
  /** Hides the label from sight, where what is beside the switch already says what it turns on. It still names the switch. */
  readonly isLabelHidden?: boolean;
  readonly isSelected?: boolean;
  readonly defaultSelected?: boolean;
  readonly onChange?: (isSelected: boolean) => void;
  readonly isDisabled?: boolean;
  readonly name?: string;
}

/** A setting that is on or off, and takes effect at once. */
export function Switch({ label, description, isLabelHidden = false, isSelected, defaultSelected, onChange, isDisabled = false, name }: SwitchProps) {
  const descriptionId = useId();
  const help = useFieldHelp(label, description);
  const below = help.below;
  const control = (
    <AriaSwitch
      className={switchClass}
      isDisabled={isDisabled}
      {...(below !== undefined && { 'aria-describedby': descriptionId })}
      {...(isSelected !== undefined && { isSelected })}
      {...(defaultSelected !== undefined && { defaultSelected })}
      {...(onChange && { onChange })}
      {...(name !== undefined && { name })}
    >
      <span className={switchTrackClass}>
        <span className={switchThumbClass} />
      </span>
      {isLabelHidden ? <span className={switchHiddenLabelClass}>{label}</span> : label}
    </AriaSwitch>
  );
  if (below === undefined) return <LabelWithTip tip={help.tip}>{control}</LabelWithTip>;
  return (
    <div className={switchFieldClass}>
      {control}
      <p id={descriptionId} className={switchDescriptionClass}>
        {below}
      </p>
    </div>
  );
}
