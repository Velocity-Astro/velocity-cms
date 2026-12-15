# Velocity CMS connect relay

The one fixed address the services know (Polar, Google, Stripe and the rest), which sends a site
owner's sign-in back to whichever Velocity CMS site started it. Sites use it under Settings,
Connected accounts. The relay itself is `AccountRelay` in `@velocity-astro/cms-api`
(`packages/cms-api/src/accounts/relay.ts`, with its tests); this folder only deploys it.

It keeps nothing. For a public service (Polar) it never sees a token: the site exchanges the code
with a verifier only the site holds. For a confidential service (Google, Stripe, Slack, Mailchimp,
HubSpot) it exchanges the code with the app's secret and hands the tokens back in a box only the
site that asked can open, and later renews them when that site asks.

Velocity runs it at `https://connect.deployvelocity.com`. A site uses another relay with
`VELOCITY_CMS_CONNECT_RELAY=https://…`, and anyone may run their own from this folder with their
own apps at each service.

## Deploy (Vercel)

1. New Vercel project from this repository, **Root Directory** `apps/connect-relay`, framework
   "Other". It is not part of the pnpm workspace: it installs `@velocity-astro/cms-api` from npm.
2. Environment variables (Production):
   - `VELOCITY_RELAY_SECRET`: at least 32 random characters, kept only here. Changing it ends
     sign-ins under way, nothing else.
   - `VELOCITY_RELAY_ORIGIN`: `https://connect.deployvelocity.com` (the default).
   - For each service, its app: `POLAR_CLIENT_ID` (a public client, no secret);
     `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; `STRIPE_CLIENT_ID` and `STRIPE_SECRET_KEY`;
     `SLACK_CLIENT_ID` and `SLACK_CLIENT_SECRET`; `MAILCHIMP_CLIENT_ID` and
     `MAILCHIMP_CLIENT_SECRET`; `HUBSPOT_CLIENT_ID` and `HUBSPOT_CLIENT_SECRET`. A service left
     out is not offered.
3. Domains: add `connect.deployvelocity.com`.
4. Firewall: a rate limit on `/connect`, `/renew` and `/revoke` (for example 60 requests a minute
   per address), so the relay stays free for every site.

Every app's redirect address at its service is `https://connect.deployvelocity.com/callback`.

## Check it

`https://connect.deployvelocity.com/providers` lists the services the relay offers, such as
`{"providers":[{"key":"polar","client":"public","clientId":"…"}]}`.
