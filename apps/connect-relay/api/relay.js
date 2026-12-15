/* global process, URL, Request */
import { AccountRelay } from '@velocity-astro/cms-api';

/**
 * The relay as one Vercel Function: every address of connect.deployvelocity.com comes here
 * (`vercel.json`). It keeps nothing; its settings are the project's environment variables, and
 * a service with no app set is simply not offered to sites.
 */
const env = process.env;
const client = (id, secret) => (env[id] ? { id: env[id], ...(secret && env[secret] && { secret: env[secret] }) } : undefined);
const clients = Object.fromEntries(
  Object.entries({
    polar: client('POLAR_CLIENT_ID'),
    google: client('GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'),
    stripe: client('STRIPE_CLIENT_ID', 'STRIPE_SECRET_KEY'),
    slack: client('SLACK_CLIENT_ID', 'SLACK_CLIENT_SECRET'),
    mailchimp: client('MAILCHIMP_CLIENT_ID', 'MAILCHIMP_CLIENT_SECRET'),
    hubspot: client('HUBSPOT_CLIENT_ID', 'HUBSPOT_CLIENT_SECRET'),
  }).filter(([, value]) => value !== undefined),
);

const relay = new AccountRelay({
  secret: env.VELOCITY_RELAY_SECRET ?? '',
  origin: env.VELOCITY_RELAY_ORIGIN ?? 'https://connect.deployvelocity.com',
  clients,
});

/** Vercel hands the original address over in the query of the rewrite; the relay is asked at it. */
function asked(request) {
  const url = new URL(request.url);
  const path = url.searchParams.get('__path') ?? '';
  url.searchParams.delete('__path');
  url.pathname = `/${path}`;
  return new Request(url, request);
}

export const GET = (request) => relay.handle(asked(request));
export const POST = (request) => relay.handle(asked(request));
