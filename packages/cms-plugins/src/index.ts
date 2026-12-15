import type { PluginDefinition, PluginMove } from '@velocity-astro/cms-core';
import { analytics, analyticsFrom } from './analytics/plugin.js';
import { redirects, redirectFor, redirectKey } from './redirects/plugin.js';
import { hubspot } from './hubspot/plugin.js';
import { mailchimp, mailchimpHost } from './mailchimp/plugin.js';
import { payments } from './payments/plugin.js';
import { sales, SALES_MOVES } from './sales/plugin.js';
import { seo } from './seo/plugin.js';
import { slack, slackAddress } from './slack/plugin.js';
import { webhooks } from './webhooks/plugin.js';

export { analytics, analyticsFrom, hubspot, mailchimp, mailchimpHost, payments, redirects, sales, redirectFor, redirectKey, slack, slackAddress };
export { seo } from './seo/plugin.js';
export { webhooks, deliveryAddress } from './webhooks/plugin.js';
export { amountDue, ruleFrom, type PaymentRule } from './payments/money.js';
export { stripeSigned } from './payments/stripe.js';
export { checkoutWithVisitor, isCheckoutAddress, polarSaleOf, referenceFrom, standardWebhookSigned, visitorFromCookies, type SaleNotice, type SaleSource } from './sales/sources.js';
export { buyerSummary, salesReport, type KeptOrder, type SalesReport } from './sales/orders.js';
export type { SalesAnswer, SalesCustomer, SalesImport, SalesStatus } from './sales/plugin.js';
export { analyse, type SeoAnalysis, type SeoConfig, type SeoProblem } from './seo/analyse.js';

/**
 * The plugins that come with Velocity CMS. Every site loads them, each switched off until an
 * owner activates it under Plugins, so nobody needs a developer to add one. A plugin joins this
 * list when it is built on the plugin surface alone and says `enabledByDefault: false`.
 */
export const catalogue: readonly PluginDefinition[] = [seo, analytics, sales, redirects, webhooks, mailchimp, slack, hubspot, payments];

/**
 * Parts of one plugin of the catalogue that another does now, for `PluginHost.load`: what an
 * owner saved for the part is moved once, and addresses given out before keep working.
 */
export const catalogueMoves: readonly PluginMove[] = [...SALES_MOVES];
