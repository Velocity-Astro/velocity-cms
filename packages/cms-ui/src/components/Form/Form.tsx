import { createContext, memo, use, useRef, type ReactNode } from 'react';
import { Form as AriaForm } from 'react-aria-components';
import { formVariants, type FormVariants } from './Form.variants.js';

export interface FormProps extends FormVariants {
  /** Called when the form is sent, by its submit button or by Enter in a field. The page does not reload. */
  readonly onSubmit: () => void;
  /** Names the form for screen readers when the page has more than one. */
  readonly label?: string;
  readonly children: ReactNode;
}

/** What the form holds, handed past the form itself. */
const Contents = createContext<ReactNode>(null);

/**
 * Fields that are sent together, in a column.
 *
 * Every field in a form reads what the form tells it (how it is checked), and React Aria tells it
 * afresh each time the form is drawn. A form holds what is typed, so it is drawn with every key:
 * left that way, every field of a long form would be drawn again with every key, however its own
 * value stood. So the form itself is drawn once, and only what it holds follows a change.
 */
export function Form({ onSubmit, label, children, gap }: FormProps) {
  const submit = useRef(onSubmit);
  submit.current = onSubmit;
  return (
    <Contents value={children}>
      <Frame label={label} gap={gap} submit={submit} />
    </Contents>
  );
}

const Frame = memo(function Frame({ label, gap, submit }: { readonly label: string | undefined; readonly gap: FormVariants['gap']; readonly submit: { readonly current: () => void } }) {
  return (
    <AriaForm
      className={formVariants({ gap })}
      // The app checks the values and words the errors, so they are in its language and its style.
      validationBehavior="aria"
      {...(label !== undefined && { 'aria-label': label })}
      onSubmit={(event) => {
        event.preventDefault();
        submit.current();
      }}
    >
      <Held />
    </AriaForm>
  );
});

function Held() {
  return use(Contents);
}
