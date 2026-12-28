// L'application posée sur l'écran d'accueil du téléphone s'ouvre sur la saisie terrain. Le nom du produit ne se traduit pas.
import type { MetadataRoute } from 'next';
import { routing } from '../i18n/routing';
import brand from '../../messages/fr.json' with { type: 'json' };

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: brand.Home.title,
    short_name: brand.Showcase.brand,
    lang: routing.defaultLocale,
    start_url: '/field',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0e5560',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  };
}
