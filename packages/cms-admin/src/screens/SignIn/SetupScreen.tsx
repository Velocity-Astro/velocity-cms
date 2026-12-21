import { AuthShell, Button, Form, Stack, Text, TextField, toast } from '@velocity-astro/cms-ui';
import type { ReactNode } from 'react';
import { useState } from 'react';
import type { SetupKey } from '../../app/setup.js';
import { AdminRequestError } from '../../client/errors.js';
import { useSetUpSite } from '../../client/queries.js';
import { useMessages } from '../../messages/messages-context.js';

export interface SetupScreenProps {
  readonly brand: ReactNode;
  readonly siteName: string;
  /** What unlocks the screen. Empty when nothing does: the screen then says how to give the site a code. */
  readonly keys: readonly SetupKey[];
  /** `false` when the site sends no email yet, so the welcome says to add a passkey. */
  readonly sendsEmail: boolean;
  /** Someone else set the site up first: the sign-in screen takes over. */
  readonly onTaken: () => void;
}

type Field = 'code' | 'name' | 'email';

/** An address with something before and after an @, and a dot after it. The server decides the rest. */
const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The first screen of a site nobody can sign in to yet: whoever holds its setup code makes
 * themselves its owner, and is signed in at once, with no email and nothing to copy from a log.
 */
export function SetupScreen({ brand, siteName, keys, sendsEmail, onTaken }: SetupScreenProps) {
  const messages = useMessages();
  const setUp = useSetUpSite();
  const [values, setValues] = useState<Record<Field, string>>({ code: '', name: '', email: '' });
  const [problems, setProblems] = useState<Partial<Record<Field, string>>>({});

  if (keys.length === 0) {
    return (
      <AuthShell brand={brand} title={messages.setup.shutTitle} description={messages.setup.shut}>
        <Stack gap={1}>
          <Text tone="muted" size="sm">
            {messages.setup.shutCommand}
          </Text>
          <Text size="sm" mono>
            {messages.setup.shutCommandLine}
          </Text>
        </Stack>
      </AuthShell>
    );
  }

  const change = (field: Field) => (value: string) => {
    setValues((now) => ({ ...now, [field]: value }));
    setProblems((now) => ({ ...now, [field]: undefined }));
  };

  const submit = () => {
    const owner = { code: values.code.trim(), name: values.name.trim(), email: values.email.trim() };
    const found: Partial<Record<Field, string>> = {
      ...(owner.code === '' && { code: messages.setup.codeMissing }),
      ...(owner.name === '' && { name: messages.setup.nameMissing }),
      ...(owner.email === '' ? { email: messages.signIn.emailMissing } : !LOOKS_LIKE_EMAIL.test(owner.email) && { email: messages.signIn.emailInvalid }),
    };
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    setUp.mutate(owner, {
      onSuccess: (user) =>
        toast({
          title: messages.setup.welcome(user.name),
          description: sendsEmail ? messages.setup.welcomeDescription(siteName) : messages.setup.welcomeNoEmail(siteName),
          tone: 'success',
        }),
      onError: (error) => {
        if (error instanceof AdminRequestError && error.code === 'conflict') {
          toast({ title: error.message, tone: 'danger' });
          return onTaken();
        }
        const issues = error instanceof AdminRequestError ? error.issues : [];
        const named = Object.fromEntries(issues.flatMap((issue) => (issue.path[0] === 'code' || issue.path[0] === 'name' || issue.path[0] === 'email' ? [[issue.path[0], issue.message]] : [])));
        setProblems(named);
      },
    });
  };

  const fieldless = setUp.error && !(setUp.error instanceof AdminRequestError && setUp.error.issues.length > 0) ? setUp.error.message : undefined;
  const problem = (field: Field) => (problems[field] !== undefined ? { errorMessage: problems[field] } : {});

  return (
    <AuthShell brand={brand} title={messages.setup.title(siteName)} description={messages.setup.description} footer={<Text tone="muted" size="sm">{messages.setup.closes}</Text>}>
      <Stack gap={3}>
        <Form onSubmit={submit} label={messages.setup.title(siteName)}>
          <TextField
            label={messages.setup.code}
            type="password"
            name="setup-code"
            autoComplete="off"
            description={messages.setup.codeFrom(keys)}
            value={values.code}
            onChange={change('code')}
            {...problem('code')}
          />
          <TextField label={messages.setup.name} name="name" autoComplete="name" value={values.name} onChange={change('name')} {...problem('name')} />
          <TextField
            label={messages.setup.email}
            type="email"
            name="email"
            autoComplete="email"
            description={messages.setup.emailNote}
            value={values.email}
            onChange={change('email')}
            {...problem('email')}
          />
          <Button type="submit" fullWidth isPending={setUp.isPending}>
            {messages.setup.submit}
          </Button>
        </Form>
        {fieldless !== undefined && (
          <Text tone="danger" size="sm">
            {fieldless}
          </Text>
        )}
      </Stack>
    </AuthShell>
  );
}
