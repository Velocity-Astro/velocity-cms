import { expect, it } from 'vitest';
import { demoBarFrom } from './demo-bar.js';

it('keeps what a site describes, trimmed, with every link marked', () => {
  expect(
    demoBarFrom({
      label: ' Restaurant template demo ',
      links: [
        { label: 'Template page', href: 'https://deployvelocity.com/premium/restaurant/', secondary: true },
        { label: 'Buy the template', href: 'https://deployvelocity.com/buy/restaurant/', primary: true },
        { label: 'Menu', href: '/menu/' },
      ],
    }),
  ).toEqual({
    label: 'Restaurant template demo',
    links: [
      { label: 'Template page', href: 'https://deployvelocity.com/premium/restaurant/', primary: false, secondary: true },
      { label: 'Buy the template', href: 'https://deployvelocity.com/buy/restaurant/', primary: true, secondary: false },
      { label: 'Menu', href: '/menu/', primary: false, secondary: false },
    ],
  });
});

it('refuses, by name, a link that leads off the site any way but https', () => {
  for (const href of ['http://example.com/', '//example.com/', 'javascript:alert(1)', 'menu', '/\\example.com']) {
    expect(() => demoBarFrom({ label: 'Demo', links: [{ label: 'Elsewhere', href }] })).toThrow('link "Elsewhere"');
  }
});

it('says what to change when the words are missing or there are too many links', () => {
  expect(() => demoBarFrom({ label: ' ' })).toThrow('`label`');
  expect(() => demoBarFrom({ label: 'Demo', links: Array.from({ length: 5 }, () => ({ label: 'A', href: '/' })) })).toThrow('at most 4 links');
});
