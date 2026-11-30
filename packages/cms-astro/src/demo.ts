import { isHosted } from './hosted.js';

/**
 * The email of the person a public demo shares, from `VELOCITY_CMS_DEMO_VISITOR`, when the site
 * is one. Everyone the demo signs in is that person: they may try everything their role allows
 * but nothing that reaches past the demo (`Actor.demo`), and the site sends nothing out to an
 * address someone typed (`CmsOptions.demo`). A server that runs many sites has no demo.
 */
export function demoVisitor(): string | undefined {
  if (isHosted()) return undefined;
  const email = process.env.VELOCITY_CMS_DEMO_VISITOR?.trim();
  return email === undefined || email === '' ? undefined : email;
}
