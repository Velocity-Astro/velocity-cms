import type { Timestamp } from './model.js';

/**
 * Accounts on other services that a site is connected to: an owner presses Connect, signs in at
 * Polar, Stripe or Google and presses Allow, and every plugin that declared it needs that
 * service can use the account. Nobody copies a key. This file is the shapes; the rules are
 * `AccountService`'s, and speaking to the services is the host's (`AccountLink`).
 */

/** The services a site can connect to, by the key a plugin names them with. */
export type AccountProvider = 'polar' | 'stripe' | 'google' | 'slack' | 'mailchimp' | 'hubspot';

/** Each service's name as people read it, in the order the editor lists them. */
export const ACCOUNT_PROVIDERS: Readonly<Record<AccountProvider, string>> = {
  polar: 'Polar',
  stripe: 'Stripe',
  google: 'Google',
  slack: 'Slack',
  mailchimp: 'Mailchimp',
  hubspot: 'HubSpot',
};

export const isAccountProvider = (value: unknown): value is AccountProvider => typeof value === 'string' && Object.hasOwn(ACCOUNT_PROVIDERS, value);

/**
 * What a connection holds to act for the account. Opaque to the CMS: the host's link makes it,
 * renews it and uses it. It is sealed with the site's secret before it is kept, and nothing ever
 * sends it to the editor or to a plugin.
 */
export interface AccountTokens {
  readonly access: string;
  readonly refresh?: string;
  /** When `access` stops working. Left out for one that does not expire. */
  readonly expiresAt?: Timestamp;
  /** The app the tokens were given to, where renewing them needs it. */
  readonly clientId?: string;
  /** The scopes the service granted, when it said. */
  readonly scopes?: readonly string[];
}

/** What a service says about the account that was connected. */
export interface AccountGrant {
  readonly tokens: AccountTokens;
  /** The account's own id at the service, such as an organization's. */
  readonly accountId: string;
  /** The account's name, as the editor shows it. */
  readonly accountName: string;
}

/** A request a plugin sends to a connected service. Only a path: the host is the service's own. */
export interface AccountRequest {
  readonly method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  /** The path on the service's API, starting with one slash, such as `/v1/webhooks/endpoints`. */
  readonly path: string;
  /** For a service whose API answers on several hosts (Google), which of its own: such as `https://analyticsdata.googleapis.com`. Left out, its first. */
  readonly host?: string;
  readonly query?: Readonly<Record<string, string>>;
  /** Sent as JSON. */
  readonly body?: unknown;
  /** Sent as a form, for services that take one (Stripe). Not with `body`. */
  readonly form?: Readonly<Record<string, string>>;
}

/** What the service answered: its status, and its body read from JSON (`null` when it was not JSON). */
export interface AccountAnswer {
  readonly status: number;
  readonly data: unknown;
}

/** One service as the editor lists it. Never a token. */
export interface AccountInfo {
  readonly provider: AccountProvider;
  readonly name: string;
  /** Whether this site can connect to it now: its host knows how. */
  readonly available: boolean;
  /** Whether it can also be connected with a key pasted by hand. */
  readonly takesKey: boolean;
  /** The plugins that use it, by label, when they are switched on. */
  readonly usedBy: readonly string[];
  readonly connection?: {
    readonly accountId: string;
    readonly accountName: string;
    readonly connectedAt: Timestamp;
    /** `link` when an owner pressed Connect, `key` when they pasted one. */
    readonly via: 'link' | 'key';
    /** Why it stopped working, until an owner connects again. */
    readonly problem?: string;
    /** Scopes a plugin needs that the connection was not given: connecting again asks for them. */
    readonly missingScopes: readonly string[];
  };
}

/** What a plugin says it needs of a service. */
export interface PluginAccountDef {
  readonly provider: AccountProvider;
  /** The fewest scopes the plugin needs, as the service names them. */
  readonly scopes: readonly string[];
  /** Why, in words an owner reads beside the Connect button. */
  readonly why?: string;
}
