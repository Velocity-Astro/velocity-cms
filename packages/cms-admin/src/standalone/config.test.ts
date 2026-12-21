import { expect, it } from 'vitest';
import { parseEditorConfig } from './config.js';

const config = { siteName: 'Lakeshore Realty', adminPath: '/admin', apiPath: '/api/cms', authPath: '/api/cms/auth' };

it('reads what the server wrote into the page, and nothing else', () => {
  expect(parseEditorConfig(JSON.stringify({ ...config, secret: 'never' }))).toEqual({ ...config, setup: { needsOwner: false, keys: [] } });
});

it('says what is missing when the page was not served by the CMS', () => {
  expect(() => parseEditorConfig(null)).toThrow('siteName, adminPath, apiPath, authPath');
  expect(() => parseEditorConfig('{oops')).toThrow('must be served by the Velocity CMS integration');
  expect(() => parseEditorConfig(JSON.stringify({ ...config, apiPath: 5 }))).toThrow('(apiPath)');
});

it('carries a public demo\'s strip, and leaves out a link that would leave the site by another way than https', () => {
  const demoBar = {
    label: 'Restaurant template demo',
    links: [
      { label: 'Buy', href: 'https://deployvelocity.com/buy/restaurant/', primary: true },
      { label: 'Menu', href: '/menu/' },
      { label: 'Elsewhere', href: '//evil.example/' },
      { label: 'Script', href: 'javascript:alert(1)' },
    ],
  };
  expect(parseEditorConfig(JSON.stringify({ ...config, demoBar })).demoBar).toEqual({
    label: 'Restaurant template demo',
    links: [
      { label: 'Buy', href: 'https://deployvelocity.com/buy/restaurant/', primary: true, secondary: false },
      { label: 'Menu', href: '/menu/', primary: false, secondary: false },
    ],
  });
  expect(parseEditorConfig(JSON.stringify({ ...config, demoBar: { label: 5 } })).demoBar).toBeUndefined();
});

it('reads whether the site needs its first owner, and only the keys it knows', () => {
  expect(parseEditorConfig(JSON.stringify({ ...config, needsOwner: true, setupKeys: ['secret', 'code', 'password'] })).setup).toEqual({ needsOwner: true, keys: ['code', 'secret'] });
  expect(parseEditorConfig(JSON.stringify({ ...config, needsOwner: 'yes', setupKeys: 'code' })).setup).toEqual({ needsOwner: false, keys: [] });
});
