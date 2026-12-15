import { liveFields, type FormDef } from '@velocity-astro/cms-core';
import { Button, Dialog, FieldHelp, Form, Group, NumberField, Select, Switch, TextArea, TextField, toast } from '@velocity-astro/cms-ui';
import { SlidersHorizontal } from 'lucide-react';
import { useState } from 'react';
import { AdminRequestError } from '../../client/errors.js';
import { useCustomFields, useUpdateForm } from '../../client/queries.js';
import { localized } from '../../lib/content.js';
import { ChangedElsewhere } from '../../app/ChangedElsewhere.js';
import { useClosing } from '../../lib/use-closing.js';
import { isConflict, useDraft } from '../../lib/use-draft.js';
import { useLocale, useMessages } from '../../messages/messages-context.js';

const NO_PROBLEMS: Readonly<Record<string, string>> = {};
const NONE = ':none';
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface FormSettingsDialogProps {
  readonly form: FormDef;
  readonly onClose: () => void;
}

/** The panel for what a form is called, who hears of an answer, which fields say who sent it, and how long answers are kept. */
export function FormSettingsDialog({ form, onClose }: FormSettingsDialogProps) {
  const { close, dialog } = useClosing(onClose);
  const messages = useMessages();
  const locale = useLocale();
  const language = locale.split('-')[0] ?? locale;
  const update = useUpdateForm();
  const fields = liveFields(form.fields);
  const keyOf = (id: string | undefined) => fields.find((field) => field.id === id)?.key ?? NONE;

  // Which of the form's fields fills each of the site's own fields for contacts, by the custom field's id.
  const custom = liveFields(useCustomFields().data?.contact ?? []);
  // Only what is changed here is held: the rest is the form as it is now, so what someone else saved meanwhile is kept.
  const draft = useDraft<{ name: string; isOpen: boolean; notify: string; senderName: string; senderEmail: string; senderPhone: string; success: string; submitLabel: string; days: number | null; startsDeal: boolean; fills: Readonly<Record<string, string>> }>({
    name: localized(form.label, locale),
    isOpen: form.open,
    notify: form.notify.join('\n'),
    senderName: keyOf(form.contact?.name),
    senderEmail: keyOf(form.contact?.email),
    senderPhone: keyOf(form.contact?.phone),
    success: form.success ? localized(form.success, locale) : '',
    submitLabel: form.submitLabel ? localized(form.submitLabel, locale) : '',
    days: form.retentionDays ?? null,
    startsDeal: form.startsDeal === true,
    fills: Object.fromEntries(Object.entries(form.fills ?? {}).map(([fieldId, customId]) => [customId, keyOf(fieldId)])),
  });
  const { name, isOpen, notify, senderName, senderEmail, senderPhone, success, submitLabel, days, startsDeal, fills } = draft.values;
  const { changed } = draft;
  const named = {
    name: messages.forms.formName,
    isOpen: messages.forms.isOpen,
    notify: messages.forms.notify,
    senderName: messages.forms.senderName,
    senderEmail: messages.forms.senderEmail,
    senderPhone: messages.forms.senderPhone,
    success: messages.forms.success,
    submitLabel: messages.forms.submitLabel,
    days: messages.forms.retention,
    startsDeal: messages.forms.startsDeal,
    fills: messages.forms.fillsHelp,
  };
  const [problems, setProblems] = useState(NO_PROBLEMS);

  // Each mark is offered the fields of the kind that can hold it.
  const choices = (type: string) => [{ id: NONE, label: messages.forms.noField }, ...fields.filter((field) => field.type === type).map((field) => ({ id: field.key, label: localized(field.label, locale) }))];
  const words = (text: string, was: FormDef['success']) => (text.trim() === '' ? null : { ...was, [language]: text.trim() });

  const send = () => {
    if (name.trim() === '') return setProblems({ label: messages.forms.nameNeeded });
    setProblems(NO_PROBLEMS);
    update.mutate(
      {
        id: form.id,
        changes: {
          // Only what was changed here: a setting someone else changed meanwhile is not put back as it was.
          ...('name' in changed && { label: { ...form.label, [language]: name.trim() } }),
          ...('isOpen' in changed && { open: isOpen }),
          ...('notify' in changed && { notify: notify.split(/[\n,;]+/) }),
          ...(('senderName' in changed || 'senderEmail' in changed || 'senderPhone' in changed) && {
            contact: {
              ...(senderName !== NONE && { name: senderName }),
              ...(senderEmail !== NONE && { email: senderEmail }),
              ...(senderPhone !== NONE && { phone: senderPhone }),
            },
          }),
          ...('success' in changed && { success: words(success, form.success) }),
          ...('submitLabel' in changed && { submitLabel: words(submitLabel, form.submitLabel) }),
          ...('days' in changed && { retentionDays: days }),
          ...('fills' in changed && { fills: Object.fromEntries(Object.entries(fills).flatMap(([customId, key]) => (key === NONE ? [] : [[key, customId]]))) }),
          ...('startsDeal' in changed && { startsDeal }),
          expectedRevision: form.revision,
        },
      },
      {
        onSuccess: () => {
          toast({ title: messages.forms.saved, tone: 'success' });
          close();
        },
        onError: (error) => {
          // What the server said about a setting goes on that setting.
          const about = error instanceof AdminRequestError ? String(error.issues[0]?.path[0] ?? '') : '';
          if (about !== '') setProblems({ [about]: messageOf(error) });
          toast({ title: messages.forms.notSaved, description: isConflict(error) ? messages.app.savedElsewhere : messageOf(error), tone: 'danger' });
        },
      },
    );
  };

  const title = messages.forms.settingsTitle(localized(form.label, locale));
  return (
    <Dialog
      {...dialog}
      placement="side"
      icon={SlidersHorizontal}
      kicker={messages.forms.settingsKicker}
      title={title}
      description={messages.forms.settingsDescription}
      closeLabel={messages.app.dismiss}
      footer={
        <>
          <Button variant="secondary" onPress={close}>
            {messages.editor.cancel}
          </Button>
          <Button isPending={update.isPending} onPress={send}>
            {messages.forms.save}
          </Button>
        </>
      }
    >
      <FieldHelp tipLabel={messages.forms.aboutSetting}>
        <Form label={title} gap={8} onSubmit={send}>
          <Group title={messages.forms.settingsGroupForm}>
            <TextField label={messages.forms.formName} value={name} onChange={(next) => draft.set('name', next)} isRequired autoComplete="off" {...(problems['label'] !== undefined && { errorMessage: problems['label'] })} />
            <Switch label={messages.forms.isOpen} description={messages.forms.isOpenHelp} isSelected={isOpen} onChange={(next) => draft.set('isOpen', next)} />
          </Group>
          <Group title={messages.forms.settingsGroupTold}>
            <TextArea label={messages.forms.notify} description={messages.forms.notifyHelp} value={notify} onChange={(next) => draft.set('notify', next)} rows={3} {...(problems['notify'] !== undefined && { errorMessage: problems['notify'] })} />
          </Group>
          <Group title={messages.forms.settingsGroupSender} description={messages.forms.senderHelp}>
            <Select label={messages.forms.senderEmail} options={choices('email')} value={senderEmail} onChange={(next) => draft.set('senderEmail', next)} />
            <Select label={messages.forms.senderName} options={choices('text')} value={senderName} onChange={(next) => draft.set('senderName', next)} />
            <Select label={messages.forms.senderPhone} options={choices('phone')} value={senderPhone} onChange={(next) => draft.set('senderPhone', next)} />
            {custom.map((field, index) => (
              <Select
                key={field.id}
                label={messages.forms.fills(localized(field.label, locale))}
                {...(index === 0 && { description: messages.forms.fillsHelp })}
                options={choices(field.type)}
                value={fills[field.id] ?? NONE}
                onChange={(key) => draft.set('fills', { ...fills, [field.id]: key })}
              />
            ))}
            <Switch label={messages.forms.startsDeal} description={messages.forms.startsDealHelp} isSelected={startsDeal} onChange={(next) => draft.set('startsDeal', next)} />
          </Group>
          <Group title={messages.forms.settingsGroupAfter}>
            <TextField label={messages.forms.success} description={messages.forms.successHelp} value={success} onChange={(next) => draft.set('success', next)} autoComplete="off" />
            <TextField label={messages.forms.submitLabel} description={messages.forms.submitLabelHelp} value={submitLabel} onChange={(next) => draft.set('submitLabel', next)} autoComplete="off" />
            <NumberField
              label={messages.forms.retention}
              description={messages.forms.retentionHelp}
              value={days}
              onChange={(next) => draft.set('days', next)}
              minValue={1}
              isInteger
              {...(problems['retentionDays'] !== undefined && { errorMessage: problems['retentionDays'] })}
            />
          </Group>
          <ChangedElsewhere names={draft.clashes.map((key) => named[key])} />
        </Form>
      </FieldHelp>
    </Dialog>
  );
}
