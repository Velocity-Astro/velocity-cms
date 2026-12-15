import type { PluginSecretInfo } from '@velocity-astro/cms-core';
import { Button, IconButton, InfoTip, Inline, Menu, SettingsList, SettingsRow, SettingsSection, Tag, TextField, toast } from '@velocity-astro/cms-ui';
import { Ellipsis, KeyRound, Lock, Plus } from 'lucide-react';
import { useState } from 'react';
import { AdminRequestError } from '../../client/errors.js';
import { useSetPluginSecret } from '../../client/queries.js';
import { localized } from '../../lib/content.js';
import { useLocale, useMessages } from '../../messages/messages-context.js';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * One key or password, as a row: Saved, with a menu to replace or remove it, or a button that
 * opens a field to type it in. What was typed is never drawn again once it is saved.
 */
function PluginSecret({ plugin, secret }: { readonly plugin: string; readonly secret: PluginSecretInfo }) {
  const messages = useMessages();
  const locale = useLocale();
  const label = localized(secret.label, locale);
  const help = secret.help !== undefined ? localized(secret.help, locale) : undefined;
  const set = useSetPluginSecret(plugin);
  const [typed, setTyped] = useState('');
  const [isTyping, setTyping] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const send = (value: string | null) => {
    setProblem(null);
    set.mutate(
      { key: secret.key, value },
      {
        onSuccess: () => {
          setTyped('');
          setTyping(false);
          toast({ title: value === null ? messages.plugins.secretWasRemoved(label) : messages.plugins.secretWasSaved(label), tone: 'success' });
        },
        onError: (error) => {
          const issue = error instanceof AdminRequestError ? error.issues.find((candidate) => candidate.path.join('.') === secret.key) : undefined;
          setProblem(issue?.message ?? messageOf(error));
          toast({ title: messages.plugins.secretNotSaved(label), description: messageOf(error), tone: 'danger' });
        },
      },
    );
  };
  const stop = () => {
    setTyped('');
    setProblem(null);
    setTyping(false);
  };

  const end = isTyping ? (
    <Button variant="ghost" size="sm" onPress={stop}>
      {messages.plugins.secretKeep}
    </Button>
  ) : secret.isSet ? (
    <>
      <Tag tone="success" icon={Lock}>
        {messages.plugins.secretSaved}
      </Tag>
      <Menu
        trigger={<IconButton label={messages.plugins.secretMore(label)} icon={Ellipsis} size="sm" />}
        actions={[
          { id: 'replace', label: messages.plugins.secretReplace },
          { id: 'remove', label: messages.plugins.secretRemove, tone: 'danger' },
        ]}
        onAction={(id) => (id === 'replace' ? setTyping(true) : send(null))}
      />
    </>
  ) : (
    <>
      {secret.optional === true && <Tag>{messages.plugins.secretOptional}</Tag>}
      <Button variant="secondary" size="sm" icon={Plus} onPress={() => setTyping(true)}>
        {messages.plugins.secretAdd}
      </Button>
    </>
  );

  return (
    <SettingsRow icon={KeyRound} label={label} {...(help !== undefined && { tip: <InfoTip label={messages.plugins.aboutSetting(label)} content={help} /> })} end={end}>
      {isTyping && (
        <Inline gap={2} align="start">
          <TextField label={label} isLabelHidden type="password" autoComplete="off" autoFocus value={typed} onChange={setTyped} {...(problem !== null && { errorMessage: problem })} />
          <Button isPending={set.isPending} isDisabled={typed.trim() === ''} onPress={() => send(typed)}>
            {messages.plugins.secretSave}
          </Button>
        </Inline>
      )}
    </SettingsRow>
  );
}

/** The keys and passwords a plugin asks for, one row each. Each is saved by itself, apart from the settings. */
export function PluginSecrets({ plugin, secrets }: { readonly plugin: string; readonly secrets: readonly PluginSecretInfo[] }) {
  const messages = useMessages();
  return (
    <SettingsSection title={messages.plugins.secretsTitle} caption={messages.plugins.secretsHelp}>
      <SettingsList>
        {secrets.map((secret) => (
          <PluginSecret key={secret.key} plugin={plugin} secret={secret} />
        ))}
      </SettingsList>
    </SettingsSection>
  );
}
