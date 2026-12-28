// La carte des sites et des équipements (mission 3.40), sans boîtier GPS. Un équipement y est montré sur son site
// enregistré, jamais « ici » : aucune position de véhicule ni de personne. Un site sans position est « à placer ».
import type { AlertId, AssetId, OrgNodeId } from '@nexttransit/domain';
import { z } from 'zod';
import { alertSeverities } from './alerts.js';
import { positionLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const count = z.number().int().nonnegative();

// ————— Demande —————

/** Des degrés, gardés à la précision de la base. */
const degrees = (limit: number) =>
  z
    .number()
    .min(-limit)
    .max(limit)
    .transform((value) => Number(value.toFixed(positionLimits.decimals)));
/** `null` retire la position : le site redevient « à placer ». */
export const sitePositionRequest = z.strictObject({
  position: z
    .strictObject({ latitude: degrees(positionLimits.latitude), longitude: degrees(positionLimits.longitude) })
    .nullable(),
});

// ————— Réponses —————

const place = z.strictObject({ id: id<OrgNodeId>(), name: z.string() });
const mapSite = place.extend({
  code: z.string(),
  /** Terminé, ou dans un lieu terminé : il se lit, il ne se place plus. */
  closed: z.boolean(),
  /** `null` : jamais placé, donc absent de la carte et présent dans « à placer ». */
  position: z.strictObject({ latitude: z.number(), longitude: z.number(), placedAt: instant }).nullable(),
  canPlace: z.boolean(),
  /** Équipements rattachés au site, brouillons compris, hors ceux qui sont sortis du parc. */
  equipment: z.strictObject({
    onSite: count,
    /** Partis vers un autre site, arrivée non confirmée : ils ne sont plus « sur le site ». */
    inTransfer: count,
    /** À l'arrêt, sur le site ou en transfert. */
    stopped: count,
  }),
  /** Alertes ouvertes que la personne peut lire sur ce site ; `null` : elle n'a pas le droit d'en lire ici. */
  alerts: z.strictObject({ open: count, critical: count }).nullable(),
});

export const mapResponse = z.strictObject({
  /** Le fond de carte gardé sur notre serveur ; `null` : pas installé, les sites restent dans la liste. */
  background: z
    .strictObject({
      /** Change avec le fichier : les morceaux de carte gardés par le navigateur ne se mélangent pas. */
      version: z.string(),
      /** Date des données OpenStreetMap ; `null` : le fichier ne la dit pas. */
      dataFrom: instant.nullable(),
      minZoom: z.number().int(),
      maxZoom: z.number().int(),
      /** Ouest, sud, est, nord, en degrés. */
      bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    })
    .nullable(),
  sites: z.array(mapSite),
});

const mapAlert = z.strictObject({ id: id<AlertId>(), number: z.number().int(), severity: z.enum(alertSeverities) });
const equipment = z.strictObject({
  assetId: id<AssetId>(),
  code: z.string(),
  className: z.string(),
  /** « En transfert vers… », le nom seul : la personne ne lit pas toujours ce site. `null` : il est sur le site. */
  transfer: z.strictObject({ to: place.pick({ name: true }), departedAt: instant }).nullable(),
  /** Début de l'arrêt en cours ; `null` : aucun arrêt déclaré. */
  stoppedSince: instant.nullable(),
  alerts: z.array(mapAlert),
});
export const mapSiteResponse = place.extend({
  equipment: z.array(equipment),
  /** Il y en a d'autres : seuls les premiers sont rendus. */
  truncated: z.boolean(),
  /** Transferts vers ce site, pour les équipements que la personne peut lire. */
  expected: z.array(
    z.strictObject({ assetId: id<AssetId>(), code: z.string(), className: z.string(), from: place, departedAt: instant }),
  ),
  /** D'autres sont attendus : seuls les premiers sont rendus. */
  expectedTruncated: z.boolean(),
  /** `false` : la personne n'a pas le droit de lire les alertes de ce site ; leur absence ne dit rien. */
  canReadAlerts: z.boolean(),
  /** Alertes du site qui ne portent sur aucun équipement de la liste : le site lui-même, un contrat, un chantier. */
  otherAlerts: z.array(mapAlert.extend({ label: z.string() })),
});

export type SitePositionRequest = z.infer<typeof sitePositionRequest>;
export type MapResponse = z.infer<typeof mapResponse>;
export type MapSite = MapResponse['sites'][number];
export type MapBackground = NonNullable<MapResponse['background']>;
export type MapSiteResponse = z.infer<typeof mapSiteResponse>;
