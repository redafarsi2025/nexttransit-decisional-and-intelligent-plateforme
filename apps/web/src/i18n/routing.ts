import { defaultLocale, locales } from '@nexttransit/contracts';
import { defineRouting } from 'next-intl/routing';

export const routing = defineRouting({
  locales,
  defaultLocale,
  // « / » mène toujours au français : la langue vient du compte, pas du navigateur.
  localeDetection: false,
});
