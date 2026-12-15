import type { AccountInfo } from '@velocity-astro/cms-core';
import { Button, Card, ConfirmDialog, Dialog, EmptyState, Form, IconButton, Inline, Stack, Table, Tag, Text, TextField, toast, type TableColumn, type TableRow } from '@velocity-astro/cms-ui';
import { KeyRound, Link2, Plug, Unplug } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { ErrorState, LoadingState } from '../../app/RequestState.js';
import { AdminRequestError } from '../../client/errors.js';
import { useAccounts, useConnectAccountWithKey, useDisconnectAccount, useFinishAccount, useStartAccount } from '../../client/queries.js';
import { leaveFor } from '../../lib/leave-for.js';
import { relativeTime } from '../../lib/relative-time.js';
import { useClosing, useLast } from '../../lib/use-closing.js';
import { useLocale, useMessages } from '../../messages/messages-context.js';

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
/** What a service's sign-in brings back to this screen, as the relay sends it. */
const RETURNED = ['state', 'provider', 'code', 'sealed', 'error'] as const;

/**
 * Connected accounts: the services the site's plugins work with (Polar, Google, Stripe…). An
 * owner connects one by signing in there and pressing Allow, and comes back here; where a
 * service takes one, a key can be pasted instead. Tokens never reach this screen.
 */
export function AccountsPanel() {
  const messages = useMessages();
  const words = messages.settings.accounts;
  const locale = useLocale();
  const accounts = useAccounts();
  const start = useStartAccount();
  const disconnect = useDisconnectAccount();
  const [keyFor, setKeyFor] = useState<AccountInfo | null>(null);
  const [leaving, setLeaving] = useState<AccountInfo | null>(null);
  const asked = useLast(leaving);
  const finishing = useFinishReturn();

  if (accounts.isPending || finishing) return <LoadingState shape="table" />;
  if (accounts.isError) return <ErrorState error={accounts.error} onRetry={() => void accounts.refetch()} />;

  const connect = (account: AccountInfo) => {
    start.mutate(account.provider, {
      onSuccess: ({ url }) => {
        toast({ title: words.leaving(account.name) });
        leaveFor(url);
      },
      onError: (error) => toast({ title: words.notStarted, description: messageOf(error), tone: 'danger' }),
    });
  };

  const columns: TableColumn[] = [
    { id: 'service', label: words.columnService },
    { id: 'state', label: words.columnState, isSecondary: true },
    { id: 'actions', label: words.columnActions, align: 'end' },
  ];
  const rows: TableRow[] = (accounts.data ?? []).map((account) => {
    const { connection } = account;
    const needsAgain = connection !== undefined && (connection.problem !== undefined || connection.missingScopes.length > 0);
    const details = connection
      ? [words.connectedAs(connection.accountName), words.connectedWith(connection.via, relativeTime(connection.connectedAt, locale))]
      : [account.usedBy.length > 0 ? words.usedBy(account.usedBy.join(', ')) : words.unused, ...(account.available ? [] : [words.notOffered])];
    return {
      id: account.provider,
      cells: {
        service: (
          <Stack gap={0}>
            <Text weight="semibold">{account.name}</Text>
            <Text size="sm" tone="muted">
              {details.join(' · ')}
            </Text>
            {connection?.problem !== undefined && (
              <Text size="sm" tone="danger">
                {connection.problem}
              </Text>
            )}
            {connection !== undefined && connection.problem === undefined && connection.missingScopes.length > 0 && (
              <Text size="sm" tone="muted">
                {words.needsMoreDescription(connection.missingScopes.join(', '))}
              </Text>
            )}
          </Stack>
        ),
        state: connection === undefined ? <Tag>{words.notConnected}</Tag> : connection.problem !== undefined ? <Tag tone="danger">{words.ended}</Tag> : connection.missingScopes.length > 0 ? <Tag tone="warning">{words.needsMore}</Tag> : <Tag tone="success">{words.connectedAs(connection.accountName)}</Tag>,
        actions: (
          <Inline gap={1} justify="end">
            {account.available && (connection === undefined || needsAgain) && (
              <Button size="sm" icon={Link2} variant={connection === undefined ? 'primary' : 'secondary'} isPending={start.isPending && start.variables === account.provider} onPress={() => connect(account)}>
                {connection === undefined ? words.connect : words.reconnect}
              </Button>
            )}
            {account.takesKey && connection === undefined && (
              <Button size="sm" icon={KeyRound} variant={account.available ? 'ghost' : 'secondary'} onPress={() => setKeyFor(account)}>
                {words.useKey}
              </Button>
            )}
            {connection !== undefined && <IconButton label={words.disconnect(account.name)} icon={Unplug} onPress={() => setLeaving(account)} />}
          </Inline>
        ),
      },
    };
  });

  return (
    <Stack gap={6}>
      <Card title={words.title} description={words.description} isFlush={rows.length > 0}>
        {rows.length === 0 ? <EmptyState icon={Plug} title={words.empty} description={words.emptyDescription} level={3} /> : <Table label={words.title} columns={columns} rows={rows} frame="none" />}
      </Card>
      {keyFor && <AccountKeyDialog account={keyFor} onClose={() => setKeyFor(null)} />}
      <ConfirmDialog
        isOpen={leaving !== null}
        onOpenChange={(isOpen) => !isOpen && setLeaving(null)}
        title={words.disconnectTitle(asked?.name ?? '')}
        confirmLabel={words.disconnectConfirm}
        cancelLabel={messages.editor.cancel}
        tone="danger"
        isPending={disconnect.isPending}
        onConfirm={() => {
          if (!leaving) return;
          disconnect.mutate(leaving.provider, {
            onSuccess: () => toast({ title: words.disconnected(leaving.name), tone: 'success' }),
            onError: (error) => toast({ title: words.notDisconnected, description: messageOf(error), tone: 'danger' }),
            onSettled: () => setLeaving(null),
          });
        }}
      >
        {words.disconnectDescription}
      </ConfirmDialog>
    </Stack>
  );
}

/**
 * The browser came back from a service's sign-in with what it brought in the address: hand it to
 * the server once, take it out of the address, and say how it went. True while that is under way.
 */
function useFinishReturn(): boolean {
  const words = useMessages().settings.accounts;
  const [address, setAddress] = useSearchParams();
  const finish = useFinishAccount();
  const sent = useRef<string | null>(null);
  const state = address.get('state');

  useEffect(() => {
    if (state === null || sent.current === state) return;
    sent.current = state;
    const returned: Record<string, string> = {};
    for (const name of RETURNED) {
      const value = address.get(name);
      if (value !== null) returned[name] = value;
    }
    // The address holds a code: it leaves the address, and the browser's history, at once.
    setAddress({}, { replace: true });
    finish.mutate(returned, {
      onSuccess: (account) => toast({ title: words.connected(account.name), description: words.connectedDescription(account.connection?.accountName ?? account.name), tone: 'success' }),
      onError: (error) => toast({ title: words.notConnectedTitle, description: messageOf(error), tone: 'danger' }),
    });
  }, [state, address, setAddress, finish, words]);

  return finish.isPending;
}

/** The window an owner pastes a service's key into, for a service that takes one. */
function AccountKeyDialog({ account, onClose }: { readonly account: AccountInfo; readonly onClose: () => void }) {
  const { close, dialog } = useClosing(onClose);
  const messages = useMessages();
  const words = messages.settings.accounts;
  const connect = useConnectAccountWithKey();
  const [key, setKey] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  const send = () => {
    setProblem(null);
    connect.mutate(
      { provider: account.provider, key },
      {
        onSuccess: (connected) => {
          toast({ title: words.connected(connected.name), description: words.connectedDescription(connected.connection?.accountName ?? connected.name), tone: 'success' });
          close();
        },
        onError: (error) => {
          const issue = error instanceof AdminRequestError ? error.issues[0] : undefined;
          setProblem(issue?.message ?? messageOf(error));
        },
      },
    );
  };

  return (
    <Dialog
      {...dialog}
      title={words.keyTitle(account.name)}
      closeLabel={messages.app.dismiss}
      footer={
        <>
          <Button variant="secondary" onPress={close}>
            {messages.editor.cancel}
          </Button>
          <Button isPending={connect.isPending} onPress={send}>
            {words.keySend}
          </Button>
        </>
      }
    >
      <Form label={words.keyTitle(account.name)} gap={4} onSubmit={send}>
        <Text>{words.keyDescription(account.name)}</Text>
        <TextField label={words.keyField} value={key} onChange={setKey} isRequired autoFocus autoComplete="off" type="password" description={words.keyHelp} {...(problem !== null && { errorMessage: problem })} />
      </Form>
    </Dialog>
  );
}
