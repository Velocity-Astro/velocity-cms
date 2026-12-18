import type { AccountProvider } from '@velocity-astro/cms-core';

/**
 * How each service a site connects to signs people in and answers requests. Every address is
 * fixed here: nothing a person or a plugin sends chooses where a token goes.
 *
 * `public` services take a sign-in with PKCE and no secret, so a site exchanges and renews its
 * tokens itself and the relay only sends the browser back. `confidential` ones need the app's
 * secret, which only the relay holds: it exchanges the code, and renews the tokens when asked.
 */
export interface OAuthProvider {
  readonly key: AccountProvider;
  readonly name: string;
  /** The page the owner signs in and presses Allow on. */
  readonly authorize: string;
  readonly token: string;
  readonly revoke?: string;
  /** The hosts its API answers on. A request goes to the first unless it names another of these. */
  readonly api: readonly string[];
  readonly client: 'public' | 'confidential';
  /** Whether the sign-in uses PKCE. */
  readonly pkce: boolean;
  /** How scopes are joined in the sign-in address; `none` for a service whose app names them itself (Stripe). */
  readonly scopeSeparator: ' ' | ',' | 'none';
  /** Scopes every connection asks for, such as the one that names the account. */
  readonly baseScopes: readonly string[];
  /**
   * Every scope the relay will ask the service for, `baseScopes` included. A connection that asks
   * for any other is refused, so a link someone else made can ask an owner for no more than
   * Velocity's own plugins use. A plugin that needs a new scope adds it here.
   */
  readonly relayScopes: readonly string[];
  /** More of the sign-in address, as the service needs it. */
  readonly authorizeParams?: Readonly<Record<string, string>>;
  /** How the relay hands the app's secret to the token address. */
  readonly secretIn?: 'body' | 'basic';
  /** The account's id and name, from what the token answer held, or asked of the API with the tokens. */
  readonly identity: { readonly path: string; readonly id: string; readonly name: string; readonly host?: string } | { readonly fromToken: { readonly id: string; readonly name: string } };
}

export const OAUTH_PROVIDERS: Readonly<Record<AccountProvider, OAuthProvider>> = {
  polar: {
    key: 'polar',
    name: 'Polar',
    authorize: 'https://polar.sh/oauth2/authorize',
    token: 'https://api.polar.sh/v1/oauth2/token',
    revoke: 'https://api.polar.sh/v1/oauth2/revoke',
    api: ['https://api.polar.sh'],
    client: 'public',
    pkce: true,
    scopeSeparator: ' ',
    baseScopes: ['organizations:read'],
    relayScopes: ['organizations:read', 'webhooks:read', 'webhooks:write', 'orders:read'],
    // One organization, chosen on Polar's own screen: the token reaches that one and no other.
    authorizeParams: { sub_type: 'organization' },
    identity: { path: '/v1/organizations/', id: 'items.0.id', name: 'items.0.name' },
  },
  stripe: {
    key: 'stripe',
    name: 'Stripe',
    authorize: 'https://marketplace.stripe.com/oauth/v2/authorize',
    token: 'https://api.stripe.com/v1/oauth/token',
    api: ['https://api.stripe.com'],
    client: 'confidential',
    pkce: false,
    // A Stripe App names its permissions in its manifest, not in the sign-in.
    scopeSeparator: 'none',
    baseScopes: [],
    relayScopes: [],
    secretIn: 'basic',
    identity: { path: '/v1/account', id: 'id', name: 'settings.dashboard.display_name' },
  },
  google: {
    key: 'google',
    name: 'Google',
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    api: ['https://www.googleapis.com', 'https://analyticsdata.googleapis.com', 'https://analyticsadmin.googleapis.com', 'https://openidconnect.googleapis.com'],
    client: 'confidential',
    pkce: true,
    scopeSeparator: ' ',
    baseScopes: ['openid', 'email'],
    relayScopes: ['openid', 'email', 'https://www.googleapis.com/auth/analytics.readonly', 'https://www.googleapis.com/auth/webmasters.readonly'],
    // A renewing token every time: the site reads reports long after the owner has gone. Only the
    // scopes asked for now: what the owner allowed Velocity's app before is never folded in.
    authorizeParams: { access_type: 'offline', prompt: 'consent' },
    secretIn: 'body',
    identity: { host: 'https://openidconnect.googleapis.com', path: '/v1/userinfo', id: 'sub', name: 'email' },
  },
  slack: {
    key: 'slack',
    name: 'Slack',
    authorize: 'https://slack.com/oauth/v2/authorize',
    token: 'https://slack.com/api/oauth.v2.access',
    api: ['https://slack.com'],
    client: 'confidential',
    pkce: false,
    scopeSeparator: ',',
    baseScopes: [],
    relayScopes: ['incoming-webhook'],
    secretIn: 'body',
    identity: { fromToken: { id: 'team.id', name: 'team.name' } },
  },
  mailchimp: {
    key: 'mailchimp',
    name: 'Mailchimp',
    authorize: 'https://login.mailchimp.com/oauth2/authorize',
    token: 'https://login.mailchimp.com/oauth2/token',
    api: ['https://login.mailchimp.com'],
    client: 'confidential',
    pkce: false,
    scopeSeparator: 'none',
    baseScopes: [],
    relayScopes: [],
    secretIn: 'body',
    identity: { path: '/oauth2/metadata', id: 'user_id', name: 'accountname' },
  },
  hubspot: {
    key: 'hubspot',
    name: 'HubSpot',
    authorize: 'https://app.hubspot.com/oauth/authorize',
    token: 'https://api.hubapi.com/oauth/v1/token',
    api: ['https://api.hubapi.com'],
    client: 'confidential',
    pkce: false,
    scopeSeparator: ' ',
    baseScopes: ['oauth'],
    relayScopes: ['oauth', 'crm.objects.contacts.read', 'crm.objects.contacts.write'],
    secretIn: 'body',
    identity: { path: '/account-info/v3/details', id: 'portalId', name: 'uiDomain' },
  },
};

/** A value inside an answer by its dotted path, such as `items.0.name`, as text. */
export function pick(value: unknown, path: string): string | undefined {
  let at: unknown = value;
  for (const part of path.split('.')) {
    if (Array.isArray(at)) at = at[Number(part)];
    else if (typeof at === 'object' && at !== null) at = (at as Record<string, unknown>)[part];
    else return undefined;
  }
  return typeof at === 'string' || typeof at === 'number' ? String(at) : undefined;
}
