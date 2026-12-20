import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  locales: ['fr', 'ar', 'en'],
  defaultLocale: 'fr',
  // « / » mène toujours au français : la langue vient du compte, pas du navigateur.
  localeDetection: false,
});
