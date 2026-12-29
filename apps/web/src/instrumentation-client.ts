// Chargé avant toute page. Zod essaie d'évaluer du code pour savoir s'il en a le droit ; la politique de contenu le refuse
// (lib/security-headers.ts). Sans cet essai, une violation affichée par le navigateur est toujours un vrai défaut.
import { config } from 'zod';

config({ jitless: true });
