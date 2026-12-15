import type { EntryData, PluginInfo } from '@velocity-astro/cms-core';
import { Button, Dialog, Form, Stack, Text, toast } from '@velocity-astro/cms-ui';
import { Puzzle } from 'lucide-react';
import { useState } from 'react';
import { ErrorState, LoadingState } from '../../app/RequestState.js';
import { AdminRequestError } from '../../client/errors.js';
import { usePluginSettings, useSavePluginSettings } from '../../client/queries.js';
import { FieldEditor } from '../../fields/FieldEditor.js';
import { localized } from '../../lib/content.js';
import { useClosing } from '../../lib/use-closing.js';
import { useLocale, useMessages } from '../../messages/messages-context.js';
import { PluginBoundary } from '../../plugins/PluginBoundary.js';
import { usePluginExtensions } from '../../plugins/plugin-editor.js';
import { PluginSecrets } from './PluginSecrets.js';

const NO_PROBLEMS: ReadonlyMap<string, string> = new Map();

/** A setting that holds nothing, which a plugin may fold away. */
const isEmpty = (value: unknown) => value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);

/** A plugin's settings, drawn from the fields the plugin described, with the controls entries use. */
export function PluginSettingsDialog({ plugin, onClose }: { readonly plugin: PluginInfo; readonly onClose: () => void }) {
  const { close, dialog } = useClosing(onClose);
  const messages = useMessages();
  const locale = useLocale();
  const name = localized(plugin.label, locale);
  const settings = usePluginSettings(plugin.name);
  // What the plugin draws of its own, above its settings, while it runs.
  const panels = usePluginExtensions().settingsPanels.filter((panel) => panel.plugin === plugin.name && plugin.status === 'on');
  const save = useSavePluginSettings(plugin.name);
  // What was typed since the window opened. What is saved stays the server's.
  const [typed, setTyped] = useState<EntryData>({});
  const [problems, setProblems] = useState(NO_PROBLEMS);
  const [failure, setFailure] = useState<string | null>(null);
  const [isUnfolded, setUnfolded] = useState(false);
  const values = { ...settings.data?.values, ...typed };
  const notes = settings.data?.notes ?? {};
  // What the plugin says is not needed now is folded away while it holds nothing, so a value is never hidden.
  const isFolded = (key: string, id: string) => notes[key]?.folded === true && isEmpty(settings.data?.values[id]);
  const folded = (settings.data?.fields ?? []).filter((field) => isFolded(field.key, field.id));

  const send = () => {
    setProblems(NO_PROBLEMS);
    setFailure(null);
    // A setting that was cleared is left out, as an entry's empty field is.
    save.mutate(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined)), {
      onSuccess: () => {
        toast({ title: messages.plugins.settingsSaved(name), tone: 'success' });
        close();
      },
      onError: (error) => {
        const issues = error instanceof AdminRequestError ? error.issues : [];
        setProblems(new Map(issues.map((issue) => [issue.path.join('.'), issue.message])));
        // What names no setting is said once, above the form. What was typed stays.
        if (issues.length === 0) setFailure(error instanceof Error ? error.message : String(error));
      },
    });
  };

  return (
    <Dialog
      {...dialog}
      placement="side"
      icon={Puzzle}
      kicker={messages.plugins.kicker}
      title={messages.plugins.settingsTitle(name)}
      {...(plugin.description !== undefined && { description: localized(plugin.description, locale) })}
      {...(plugin.version !== undefined && { status: { label: messages.plugins.versionTag(plugin.version) } })}
      closeLabel={messages.app.dismiss}
      footer={
        <>
          <Button variant="secondary" onPress={close}>
            {messages.editor.cancel}
          </Button>
          <Button isPending={save.isPending} isDisabled={!settings.isSuccess} onPress={send}>
            {messages.plugins.settingsSave}
          </Button>
        </>
      }
    >
      {settings.isPending && <LoadingState shape="form" />}
      {settings.isError && <ErrorState error={settings.error} onRetry={() => void settings.refetch()} />}
      {settings.isSuccess && (
        <Form label={messages.plugins.settingsTitle(name)} gap={4} onSubmit={send}>
          {failure !== null && <Text tone="danger">{`${messages.plugins.settingsNotSaved}. ${failure}`}</Text>}
          {panels.map((panel) => (
            <PluginBoundary key={panel.id}>
              <panel.Component />
            </PluginBoundary>
          ))}
          {settings.data.fields
            .filter((field) => isUnfolded || !isFolded(field.key, field.id))
            .map((field) => {
              const note = notes[field.key]?.note;
              const editor = <FieldEditor field={field} value={values[field.id]} onChange={(value) => setTyped((before) => ({ ...before, [field.id]: value }))} path={field.key} problems={problems} />;
              return note === undefined ? (
                <Stack key={field.id} gap={0}>
                  {editor}
                </Stack>
              ) : (
                <Stack key={field.id} gap={1}>
                  {editor}
                  <Text size="sm" tone="muted">
                    {note}
                  </Text>
                </Stack>
              );
            })}
          {folded.length > 0 && (
            <Button variant="ghost" size="sm" onPress={() => setUnfolded((before) => !before)}>
              {isUnfolded ? messages.plugins.settingsUnfold : messages.plugins.settingsFolded(folded.length)}
            </Button>
          )}
          {settings.data.secrets.length > 0 && <PluginSecrets plugin={plugin.name} secrets={settings.data.secrets} />}
        </Form>
      )}
    </Dialog>
  );
}
