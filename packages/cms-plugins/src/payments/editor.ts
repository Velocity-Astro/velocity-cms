import type { PluginEditorApi } from '@velocity-astro/cms-admin';
import type { AmountRule, PaymentRule } from './money.js';
import type { PaymentRecord } from './plugin.js';

/**
 * The Payments plugin's part of the editor: a Payment tab on each form, where an owner says how
 * the amount is worked out from the answers; a Payments card on each contact, with refunds; and
 * a Payments screen under Plugins, where Stripe is connected and every payment is listed.
 *
 * This function is sent to the browser as text (see `plugin.ts`), so it must stand alone: it may
 * use nothing but its argument, and no helper from this file or any other.
 */
export function paymentsEditor({ React, ui, client, links, register }: PluginEditorApi): void {
  const h = React.createElement;
  type ReactNode = ReturnType<typeof h> | null;
  const { Button, Card, ConfirmDialog, EmptyState, Inline, Link, NumberField, Segmented, Select, Skeleton, SkeletonGroup, Stack, Switch, Table, Tag, Text, TextField } = ui;
  const SCREEN = 'payments';
  const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

  /* --- Words ------------------------------------------------------------------ */

  /** Currencies whose amounts have no minor unit (the same list as `money.ts`). */
  const WHOLE = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);
  const unitOf = (currency: string) => (WHOLE.has(currency.toLowerCase()) ? 1 : 100);
  const money = (amount: number, currency: string) => {
    const unit = unitOf(currency);
    try {
      return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency.toUpperCase() }).format(amount / unit);
    } catch {
      return `${(amount / unit).toFixed(unit === 1 ? 0 : 2)} ${currency.toUpperCase()}`;
    }
  };
  /** What a person types (dollars) as what is kept (cents). */
  const toMinor = (value: number | null, currency: string) => (value === null || Number.isNaN(value) ? 0 : Math.round(value * unitOf(currency)));
  const toMajor = (amount: number | undefined, currency: string) => (amount === undefined ? null : amount / unitOf(currency));
  const day = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

  const STATUS: Readonly<Record<PaymentRecord['status'], { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info' }>> = {
    started: { label: 'Not paid yet', tone: 'neutral' },
    paid: { label: 'Paid', tone: 'success' },
    unfinished: { label: 'Not finished', tone: 'warning' },
    failed: { label: 'Failed', tone: 'danger' },
    refunded: { label: 'Refunded', tone: 'info' },
    'partly-refunded': { label: 'Partly refunded', tone: 'info' },
  };

  /* --- Asking the server ----------------------------------------------------- */

  type Loaded<T> = { status: 'loading' } | { status: 'failed'; message: string } | { status: 'done'; value: T };
  type Status = { provider: 'stripe'; hasKey: boolean; mode?: 'test' | 'live'; connected: boolean; currency: string };

  function useLoaded<T>(path: string, query?: Record<string, string>): [Loaded<T>, () => void] {
    const [state, setState] = React.useState<Loaded<T>>({ status: 'loading' });
    const [round, setRound] = React.useState(0);
    const key = `${path}?${new URLSearchParams(query).toString()}`;
    React.useEffect(() => {
      let isCurrent = true;
      client.get(path, query).then(
        (value) => isCurrent && setState({ status: 'done', value: value as T }),
        (error: unknown) => isCurrent && setState({ status: 'failed', message: messageOf(error) }),
      );
      return () => {
        isCurrent = false;
      };
      // The key says everything the request depends on.
    }, [key, round]);
    return [state, () => setRound((count) => count + 1)];
  }

  const loading = (label: string) =>
    h(SkeletonGroup, { label, children: h(Stack, { gap: 3, children: [h(Skeleton, { key: 1, width: '1/3' }), h(Skeleton, { key: 2, width: 'full' }), h(Skeleton, { key: 3, width: '3/4' })] }) });
  const failed = (title: string, message: string, onRetry: () => void) =>
    h(EmptyState, { level: 3, title, description: message, action: h(Button, { variant: 'secondary', size: 'sm', onPress: onRetry, children: 'Try again' }) });
  const quiet = (words: string) => h(Text, { size: 'sm', tone: 'muted', children: words });

  /* --- How Stripe is connected ------------------------------------------------- */

  /** Says what is missing before a form can take a payment, with the way to fix it. */
  const statusNote = (status: Status): ReactNode => {
    if (!status.hasKey)
      return h(Inline, { gap: 2, children: [h(Tag, { key: 'tag', tone: 'warning', children: 'No Stripe key' }), h(Text, { key: 'words', size: 'sm', children: 'Save a Stripe secret key in the plugin’s settings, then connect it on the ' }), h(Link, { key: 'link', href: links.screen(SCREEN), children: 'Payments screen' })] });
    if (!status.connected)
      return h(Inline, { gap: 2, children: [h(Tag, { key: 'tag', tone: 'warning', children: 'Not connected' }), h(Text, { key: 'words', size: 'sm', children: 'Stripe cannot tell the site a payment went through yet. Press Connect on the ' }), h(Link, { key: 'link', href: links.screen(SCREEN), children: 'Payments screen' })] });
    return h(Inline, { gap: 2, children: [h(Tag, { key: 'tag', tone: status.mode === 'live' ? 'success' : 'info', children: status.mode === 'live' ? 'Live payments' : 'Test mode' }), quiet(status.mode === 'live' ? 'Visitors pay for real.' : 'Stripe takes test cards only, such as 4242 4242 4242 4242. No money moves.')] });
  };

  function ConnectCard(): ReactNode {
    const [status, reload] = useLoaded<Status>('/status');
    const [isPending, setPending] = React.useState(false);
    const connect = () => {
      setPending(true);
      client.post('/connect').then(
        () => {
          ui.toast({ title: 'Stripe connected', description: 'Stripe now tells the site when a payment goes through.', tone: 'success' });
          reload();
        },
        (error: unknown) => ui.toast({ title: 'Stripe was not connected', description: messageOf(error), tone: 'danger' }),
      ).finally(() => setPending(false));
    };
    return h(Card, {
      title: 'Stripe',
      description: 'Visitors pay on Stripe’s own checkout page, so no card details reach the site. Stripe sends the receipt.',
      children:
        status.status === 'loading'
          ? loading('Loading how Stripe is connected')
          : status.status === 'failed'
            ? failed('How Stripe is connected could not be loaded', status.message, reload)
            : h(Stack, {
                gap: 3,
                children: [
                  h(React.Fragment, { key: 'note' }, statusNote(status.value)),
                  status.value.hasKey &&
                    h(Inline, {
                      key: 'connect',
                      gap: 2,
                      children: [
                        h(Button, { key: 'button', variant: status.value.connected ? 'secondary' : 'primary', size: 'sm', isPending, onPress: connect, children: status.value.connected ? 'Connect again' : 'Connect' }),
                        quiet(status.value.connected ? 'Connect again after you change the key.' : 'Adds this site to Stripe as the place it reports payments to.'),
                      ],
                    }),
                ],
              }),
    });
  }

  /* --- Payments, on a contact and on the screen ------------------------------- */

  function PaymentsTable({ contactId }: { contactId?: string }): ReactNode {
    const [list, reload] = useLoaded<{ items: PaymentRecord[] }>('/payments', contactId === undefined ? undefined : { contact: contactId });
    const [refunding, setRefunding] = React.useState<PaymentRecord | null>(null);
    const [isPending, setPending] = React.useState(false);
    const check = (payment: PaymentRecord) =>
      client.post(`/payments/${payment.id}/check`).then(
        () => reload(),
        (error: unknown) => ui.toast({ title: 'Stripe could not be asked', description: messageOf(error), tone: 'danger' }),
      );
    const refund = () => {
      if (!refunding) return;
      setPending(true);
      client.post(`/payments/${refunding.id}/refund`, {}).then(
        () => {
          ui.toast({ title: 'Refunded', description: 'Stripe gives the money back to the card. It can take 5 to 10 days to show.', tone: 'success' });
          setRefunding(null);
          reload();
        },
        (error: unknown) => ui.toast({ title: 'Not refunded', description: messageOf(error), tone: 'danger' }),
      ).finally(() => setPending(false));
    };
    if (list.status === 'loading') return loading('Loading payments');
    if (list.status === 'failed') return failed('Payments could not be loaded', list.message, reload);
    const items = list.value.items;
    if (items.length === 0) return quiet(contactId === undefined ? 'No payments yet. Turn one on in a form’s Payment tab.' : 'No payments from this contact.');
    return h(Stack, {
      gap: 3,
      children: [
        h(Table, {
          key: 'table',
          label: 'Payments',
          frame: 'none',
          columns: [
            { id: 'what', label: 'For' },
            { id: 'amount', label: 'Amount', align: 'end' },
            { id: 'status', label: 'Status' },
            { id: 'date', label: 'Date', isSecondary: true },
            { id: 'act', label: 'Actions', align: 'end' },
          ],
          rows: items.map((payment) => {
            const paid = payment.status === 'paid' || payment.status === 'partly-refunded';
            const shown = STATUS[payment.status];
            return {
              id: payment.id,
              cells: {
                what: h(Stack, {
                  gap: 0,
                  children: [
                    h(Text, { key: 'what', size: 'sm', weight: 'medium', truncate: true, children: payment.description }),
                    contactId === undefined && payment.email !== undefined && h(Text, { key: 'who', size: 'xs', tone: 'muted', truncate: true, children: payment.email }),
                  ],
                }),
                amount: h(Stack, {
                  gap: 0,
                  children: [
                    h(Text, { key: 'amount', size: 'sm', weight: 'semibold', children: money(payment.amount, payment.currency) }),
                    payment.refunded > 0 && h(Text, { key: 'back', size: 'xs', tone: 'muted', children: `${money(payment.refunded, payment.currency)} back` }),
                  ],
                }),
                status: h(Inline, { gap: 1, children: [h(Tag, { key: 'status', tone: shown.tone, children: shown.label }), payment.mode === 'test' && h(Tag, { key: 'test', children: 'Test' })] }),
                date: quiet(day.format(new Date(payment.paidAt ?? payment.createdAt))),
                act: h(Inline, {
                  gap: 1,
                  justify: 'end',
                  children: [
                    payment.status === 'started' && h(Button, { key: 'check', variant: 'ghost', size: 'sm', onPress: () => void check(payment), children: 'Check' }),
                    paid && h(Button, { key: 'refund', variant: 'ghost', size: 'sm', onPress: () => setRefunding(payment), children: 'Refund' }),
                  ],
                }),
              },
            };
          }),
        }),
        h(ConfirmDialog, {
          key: 'refund',
          isOpen: refunding !== null,
          onOpenChange: (isOpen: boolean) => !isOpen && setRefunding(null),
          title: 'Refund this payment?',
          confirmLabel: 'Refund',
          cancelLabel: 'Cancel',
          tone: 'danger',
          isPending,
          onConfirm: refund,
          children: refunding ? `${money(refunding.amount - refunding.refunded, refunding.currency)} goes back to the card it came from. This cannot be undone. Only an owner can refund.` : '',
        }),
      ],
    });
  }

  register.screen({
    id: SCREEN,
    label: 'Payments',
    description: 'Connect Stripe and see every payment taken with the site’s forms.',
    icon: 'credit-card',
    Component: () => h(Stack, { gap: 4, children: [h(ConnectCard, { key: 'connect' }), h(Card, { key: 'list', title: 'Payments', description: 'Newest first. A payment shows as paid once Stripe confirms it.', children: h(PaymentsTable, {}) })] }),
  });

  register.contactPanel({ id: 'payments', title: 'Payments', Component: ({ contact }) => h(PaymentsTable, { contactId: contact.id }) });

  /* --- A form's Payment tab ---------------------------------------------------- */

  type FormField = { key: string; label: string; type: string; choices?: string[] };
  type Stage = { id: string; label?: string; kind: string };
  type FormAnswer = { rule: PaymentRule | null; fields: FormField[]; stages: Stage[]; currency: string; hasEmail: boolean };
  type Draft = {
    on: boolean;
    kind: AmountRule['kind'];
    fixed: number;
    unitField: string;
    perUnit: number;
    choiceField: string;
    prices: Record<string, number>;
    extras: Record<string, number>;
    share: number;
    currency: string;
    description: string;
    paidStage: string;
    makesDeal: boolean;
  };

  const draftOf = (answer: FormAnswer): Draft => {
    const rule = answer.rule;
    const amount = rule?.amount;
    return {
      on: rule?.on ?? false,
      kind: amount?.kind ?? 'fixed',
      fixed: amount?.kind === 'fixed' ? amount.amount : 0,
      unitField: amount?.kind === 'perUnit' ? amount.field : (answer.fields.find((field) => field.type === 'number')?.key ?? ''),
      perUnit: amount?.kind === 'perUnit' ? amount.amount : 0,
      choiceField: amount?.kind === 'choices' ? amount.field : (answer.fields.find((field) => field.choices !== undefined)?.key ?? ''),
      prices: amount?.kind === 'choices' ? { ...amount.prices } : {},
      extras: { ...(rule?.extras ?? {}) },
      share: rule?.share ?? 100,
      currency: rule?.currency ?? answer.currency,
      description: rule?.description ?? '',
      paidStage: rule?.paidStage ?? '',
      makesDeal: rule?.makesDeal ?? false,
    };
  };

  const ruleOfDraft = (draft: Draft) => {
    const amount = draft.kind === 'fixed' ? { kind: 'fixed', amount: draft.fixed } : draft.kind === 'perUnit' ? { kind: 'perUnit', field: draft.unitField, amount: draft.perUnit } : { kind: 'choices', field: draft.choiceField, prices: draft.prices };
    const extras = Object.fromEntries(Object.entries(draft.extras).filter(([, price]) => price > 0));
    return {
      on: draft.on,
      amount,
      ...(Object.keys(extras).length > 0 && { extras }),
      ...(draft.share !== 100 && { share: draft.share }),
      currency: draft.currency,
      description: draft.description,
      ...(draft.paidStage !== '' && { paidStage: draft.paidStage }),
      ...(draft.makesDeal && { makesDeal: true }),
    };
  };

  function PaymentForm({ formId, answer, status, onSaved }: { formId: string; answer: FormAnswer; status: Status; onSaved: () => void }): ReactNode {
    const [draft, setDraft] = React.useState<Draft>(() => draftOf(answer));
    const [problem, setProblem] = React.useState<string | null>(null);
    const [isPending, setPending] = React.useState(false);
    const set = (change: Partial<Draft>) => setDraft((current) => ({ ...current, ...change }));
    const numbers = answer.fields.filter((field) => field.type === 'number');
    const choosers = answer.fields.filter((field) => field.choices !== undefined);
    const toggles = answer.fields.filter((field) => field.type === 'boolean');
    const chosen = choosers.find((field) => field.key === draft.choiceField);
    const priceField = (label: string, value: number, onChange: (minor: number) => void, key?: string) =>
      h(NumberField, { key, label, value: toMajor(value, draft.currency), minValue: 0, onChange: (next: number | null) => onChange(toMinor(next, draft.currency)) });
    const save = () => {
      setPending(true);
      setProblem(null);
      client.put(`/forms/${formId}`, ruleOfDraft(draft)).then(
        () => {
          ui.toast({ title: 'Payment settings saved', tone: 'success' });
          onSaved();
        },
        (error: unknown) => setProblem(messageOf(error)),
      ).finally(() => setPending(false));
    };
    const kinds = [
      { id: 'fixed', label: 'One price' },
      { id: 'perUnit', label: 'Price for each', isDisabled: numbers.length === 0 },
      { id: 'choices', label: 'Price per choice', isDisabled: choosers.length === 0 },
    ];
    return h(Stack, {
      gap: 4,
      children: [
        h(React.Fragment, { key: 'status' }, statusNote(status)),
        !answer.hasEmail && h(Text, { key: 'email', size: 'sm', tone: 'muted', children: 'This form does not name an email field, so a payment cannot be put on a contact. Choose one under Settings.' }),
        h(Switch, { key: 'on', label: 'Take a payment when this form is sent', description: 'The visitor is sent to Stripe to pay, then back to this page.', isSelected: draft.on, onChange: (on: boolean) => set({ on }) }),
        h(Segmented, { key: 'kind', label: 'How the amount is worked out', isLabelShown: true, options: kinds, selected: draft.kind, onChange: (kind: string) => set({ kind: kind as Draft['kind'] }) }),
        draft.kind === 'fixed' && priceField('Price', draft.fixed, (fixed) => set({ fixed }), 'fixed'),
        draft.kind === 'perUnit' &&
          h(Stack, {
            key: 'perUnit',
            gap: 3,
            children: [
              h(Select, { key: 'field', label: 'Count this field', options: numbers.map((field) => ({ id: field.key, label: field.label })), value: draft.unitField, onChange: (unitField: string) => set({ unitField }) }),
              priceField('Price for each', draft.perUnit, (perUnit) => set({ perUnit }), 'price'),
            ],
          }),
        draft.kind === 'choices' &&
          h(Stack, {
            key: 'choices',
            gap: 3,
            children: [
              h(Select, { key: 'field', label: 'The field whose choice sets the price', options: choosers.map((field) => ({ id: field.key, label: field.label })), value: draft.choiceField, onChange: (choiceField: string) => set({ choiceField, prices: {} }) }),
              ...(chosen?.choices ?? []).map((choice) => priceField(`Price of “${choice}”`, draft.prices[choice] ?? 0, (price) => set({ prices: { ...draft.prices, [choice]: price } }), `choice-${choice}`)),
            ],
          }),
        toggles.length > 0 &&
          h(Stack, {
            key: 'extras',
            gap: 3,
            children: [
              h(Text, { key: 'title', size: 'sm', weight: 'medium', children: 'Add-ons' }),
              quiet('A yes or no field adds this much when ticked. Leave 0 for none.'),
              ...toggles.map((field) => priceField(field.label, draft.extras[field.key] ?? 0, (price) => set({ extras: { ...draft.extras, [field.key]: price } }), `extra-${field.key}`)),
            ],
          }),
        h(NumberField, { key: 'share', label: 'Share taken now (%)', description: '100 takes the whole price. Less takes a deposit.', value: draft.share, minValue: 1, maxValue: 100, isInteger: true, onChange: (share: number | null) => set({ share: share ?? 100 }) }),
        h(TextField, { key: 'currency', label: 'Currency', description: 'A three-letter code, such as USD or EUR.', value: draft.currency.toUpperCase(), onChange: (currency: string) => set({ currency: currency.trim().toLowerCase().slice(0, 3) }) }),
        h(TextField, {
          key: 'description',
          label: 'What it is for',
          description: 'Shown on the checkout page and the receipt. Put a field’s key in braces for its answer, such as “Deposit for {date}”.',
          value: draft.description,
          onChange: (description: string) => set({ description }),
        }),
        h(Select, {
          key: 'stage',
          label: 'Once paid, move the deal to',
          options: [{ id: '', label: 'Leave it where it is' }, ...answer.stages.map((stage) => ({ id: stage.id, label: stage.label ?? stage.id }))],
          value: draft.paidStage,
          onChange: (paidStage: string) => set({ paidStage }),
        }),
        h(Switch, { key: 'deal', label: 'Start a deal when there is none', description: 'A paid form starts a deal for the sender worth what they paid.', isSelected: draft.makesDeal, onChange: (makesDeal: boolean) => set({ makesDeal }) }),
        problem !== null && h(Text, { key: 'problem', size: 'sm', tone: 'danger', children: problem }),
        h(Inline, { key: 'save', children: h(Button, { isPending, onPress: save, children: 'Save payment settings' }) }),
      ],
    });
  }

  function PaymentTab({ formId }: { formId: string }): ReactNode {
    const [answer, reload] = useLoaded<FormAnswer>(`/forms/${formId}`);
    const [status, reloadStatus] = useLoaded<Status>('/status');
    if (answer.status === 'loading' || status.status === 'loading') return loading('Loading the payment settings');
    if (answer.status === 'failed') return failed('The payment settings could not be loaded', answer.message, reload);
    if (status.status === 'failed') return failed('How Stripe is connected could not be loaded', status.message, reloadStatus);
    return h(PaymentForm, { formId, answer: answer.value, status: status.value, onSaved: reload });
  }

  register.formPanel({ id: 'payment', title: 'Payment', Component: ({ form }) => h(PaymentTab, { formId: form.id }) });
}
