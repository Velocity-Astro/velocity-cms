import { AuthShell, Button, Form, Inline, Logo, Stack, Text, TextField, toast } from '@velocity-astro/cms-ui';
import { KeyRound } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useSearchParams } from 'react-router';
import { useGo } from '../../app/use-go.js';
import { paths } from '../../app/paths.js';
import { useRequestSignInLink, useSession, useSignInWithPasskey } from '../../client/queries.js';
import { useMessages } from '../../messages/messages-context.js';
import type { EditorSetup } from '../../app/setup.js';
import { SetupCodeSignIn } from './SetupCodeSignIn.js';
import { SetupScreen } from './SetupScreen.js';

export interface SignInScreenProps {
  readonly siteName: string;
  /** `false` when the site sends no email yet, so a link asked for here goes only to the server's log. */
  readonly sendsEmail?: boolean;
  /** Whether nobody can sign in yet, so this is the setup screen, and what unlocks it. */
  readonly setup?: EditorSetup;
}

/** An address with something before and after an @, and a dot after it. The server decides the rest. */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** What the address carries when a sign-in link was expired or already used. */
const LINK_FAILED = 'link';
/** What the address carries for someone who was on their way to another screen: that screen's address. */
const NEXT = 'next';

/** Sign in with a passkey, or ask for a sign-in link by email. */
export function SignInScreen({ siteName, sendsEmail = true, setup = { needsOwner: false, keys: [] } }: SignInScreenProps) {
  const messages = useMessages();
  const go = useGo();
  const session = useSession();
  const sendLink = useRequestSignInLink();
  const passkey = useSignInWithPasskey();
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string>();
  // Set when someone else set the site up first, while this page was open.
  const [isTaken, setTaken] = useState(false);
  const [isWithCode, setWithCode] = useState(false);
  // An owner may sign in with the setup code only while no link can reach them.
  const takesCode = !sendsEmail && setup.keys.length > 0;
  // A sign-in link that no longer works sends the person back here, saying so in the address.
  const [search] = useSearchParams();
  const linkFailed = search.has(LINK_FAILED) || search.has('error');
  // Someone sent here on their way to connect an app goes on to it once they are signed in.
  const asked = search.get(NEXT);
  const next = asked?.startsWith(`${paths.connect}?`) === true ? asked : undefined;

  if (session.data) return <Navigate to={next ?? paths.home} replace />;

  const brand = (
    <Inline gap={2} align="center">
      <Logo label={messages.app.product} />
      <Text weight="semibold">{siteName}</Text>
    </Inline>
  );

  if (setup.needsOwner && !isTaken) {
    return <SetupScreen brand={brand} siteName={siteName} keys={setup.keys} sendsEmail={sendsEmail} onTaken={() => setTaken(true)} />;
  }
  if (takesCode && isWithCode) return <SetupCodeSignIn brand={brand} keys={setup.keys} onBack={() => setWithCode(false)} />;

  // Said where the link is asked for and again once it was, since it will not arrive.
  const noEmail = sendsEmail ? null : (
    <Stack gap={1}>
      <Text weight="semibold" size="sm">
        {messages.signIn.noEmailTitle}
      </Text>
      {takesCode && (
        <Stack gap={2}>
          <Text tone="muted" size="sm">
            {messages.signIn.withCodeNote}
          </Text>
          <Button variant="secondary" fullWidth onPress={() => setWithCode(true)}>
            {messages.signIn.withCode}
          </Button>
        </Stack>
      )}
      <Text tone="muted" size="sm">
        {messages.signIn.noEmail}
      </Text>
      <Text size="sm" mono>
        {messages.signIn.noEmailCommand}
      </Text>
      <Text tone="muted" size="sm">
        {messages.signIn.noEmailCloudflare}
      </Text>
      <Text size="sm" mono>
        {messages.signIn.noEmailCloudflareCommand}
      </Text>
      <Text tone="muted" size="sm">
        {messages.signIn.noEmailMore}
      </Text>
    </Stack>
  );

  if (sendLink.isSuccess) {
    return (
      <AuthShell brand={brand} title={messages.signIn.linkSentTitle} description={messages.signIn.linkSent(sendLink.variables.email)}>
        <Stack gap={3}>
          {noEmail}
          <Button variant="secondary" fullWidth onPress={() => sendLink.reset()}>
            {messages.signIn.useAnotherEmail}
          </Button>
        </Stack>
      </AuthShell>
    );
  }

  const submit = () => {
    const address = email.trim();
    if (address === '') return setEmailError(messages.signIn.emailMissing);
    if (!LOOKS_LIKE_EMAIL.test(address)) return setEmailError(messages.signIn.emailInvalid);
    setEmailError(undefined);
    sendLink.mutate({ email: address, next });
  };

  const failure =
    sendLink.error?.message ?? (passkey.isError ? messages.signIn.passkeyFailed : linkFailed ? messages.signIn.linkFailed : undefined);

  return (
    <AuthShell brand={brand} title={messages.signIn.title} description={next === undefined ? messages.signIn.description : messages.signIn.toConnect}>
      <Stack gap={3}>
        <Form onSubmit={submit} label={messages.signIn.title}>
          <TextField
            label={messages.signIn.email}
            type="email"
            name="email"
            autoComplete="email webauthn"
            value={email}
            onChange={(value) => {
              setEmail(value);
              setEmailError(undefined);
            }}
            {...(emailError !== undefined && { errorMessage: emailError })}
          />
          <Button type="submit" fullWidth isPending={sendLink.isPending}>
            {messages.signIn.sendLink}
          </Button>
        </Form>
        <Button
          variant="secondary"
          icon={KeyRound}
          fullWidth
          isPending={passkey.isPending}
          onPress={() =>
            passkey.mutate(undefined, {
              onSuccess: (user) => {
                go(next ?? paths.home);
                toast({ title: messages.signIn.signedIn(user.name), tone: 'success' });
              },
            })
          }
        >
          {messages.signIn.usePasskey}
        </Button>
        {failure !== undefined && (
          <Text tone="danger" size="sm">
            {failure}
          </Text>
        )}
        {noEmail}
      </Stack>
    </AuthShell>
  );
}
