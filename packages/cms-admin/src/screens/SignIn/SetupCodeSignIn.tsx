import { AuthShell, Button, Form, Stack, Text, TextField, toast } from '@velocity-astro/cms-ui';
import type { ReactNode } from 'react';
import { useState } from 'react';
import type { SetupKey } from '../../app/setup.js';
import { AdminRequestError } from '../../client/errors.js';
import { useSignInWithSetupCode } from '../../client/queries.js';
import { useMessages } from '../../messages/messages-context.js';

export interface SetupCodeSignInProps {
  readonly brand: ReactNode;
  /** What the code is, for the field's description. */
  readonly keys: readonly SetupKey[];
  readonly onBack: () => void;
}

type Field = 'code' | 'email';

const LOOKS_LIKE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Signs an owner in with the site's setup code, while the site sends no email and no link can reach them. */
export function SetupCodeSignIn({ brand, keys, onBack }: SetupCodeSignInProps) {
  const messages = useMessages();
  const signIn = useSignInWithSetupCode();
  const [values, setValues] = useState<Record<Field, string>>({ code: '', email: '' });
  const [problems, setProblems] = useState<Partial<Record<Field, string>>>({});

  const change = (field: Field) => (value: string) => {
    setValues((now) => ({ ...now, [field]: value }));
    setProblems((now) => ({ ...now, [field]: undefined }));
  };

  const submit = () => {
    const owner = { code: values.code.trim(), email: values.email.trim() };
    const found: Partial<Record<Field, string>> = {
      ...(owner.email === '' ? { email: messages.signIn.emailMissing } : !LOOKS_LIKE_EMAIL.test(owner.email) && { email: messages.signIn.emailInvalid }),
      ...(owner.code === '' && { code: messages.setup.codeMissing }),
    };
    setProblems(found);
    if (Object.keys(found).length > 0) return;
    signIn.mutate(owner, {
      onSuccess: (user) => toast({ title: messages.signIn.signedIn(user.name), tone: 'success' }),
      onError: (error) => {
        const issues = error instanceof AdminRequestError ? error.issues : [];
        setProblems(Object.fromEntries(issues.flatMap((issue) => (issue.path[0] === 'code' || issue.path[0] === 'email' ? [[issue.path[0], issue.message]] : []))));
      },
    });
  };

  const fieldless = signIn.error && !(signIn.error instanceof AdminRequestError && signIn.error.issues.length > 0) ? signIn.error.message : undefined;
  const problem = (field: Field) => (problems[field] !== undefined ? { errorMessage: problems[field] } : {});

  return (
    <AuthShell brand={brand} title={messages.signIn.withCodeTitle} description={messages.signIn.withCodeDescription}>
      <Stack gap={3}>
        <Form onSubmit={submit} label={messages.signIn.withCodeTitle}>
          <TextField label={messages.signIn.email} type="email" name="email" autoComplete="email" value={values.email} onChange={change('email')} {...problem('email')} />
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
          <Button type="submit" fullWidth isPending={signIn.isPending}>
            {messages.signIn.withCodeSubmit}
          </Button>
        </Form>
        <Button variant="secondary" fullWidth onPress={onBack}>
          {messages.signIn.back}
        </Button>
        {fieldless !== undefined && (
          <Text tone="danger" size="sm">
            {fieldless}
          </Text>
        )}
      </Stack>
    </AuthShell>
  );
}
