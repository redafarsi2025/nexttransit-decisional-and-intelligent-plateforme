import type messages from '../../messages/fr.json';
import type { routing } from './routing';

// Une clé ou une langue inconnue est une erreur de compilation.
declare module 'next-intl' {
  interface AppConfig {
    Locale: (typeof routing.locales)[number];
    Messages: typeof messages;
  }
}
