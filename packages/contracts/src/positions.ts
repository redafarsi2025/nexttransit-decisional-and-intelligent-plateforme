// Positions GPS (mission 3.44). Une position dit où se trouve la personne qui conduit : elle demande un droit à part, et
// chaque lecture est inscrite au carnet de la loi 18-07. Aucune vitesse, aucun nom de conducteur.
import type { AssetId, DeviceId, DeviceMappingId, OrgNodeId } from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, textLine } from './fleet.js';
import { earliestDay, latestDay, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
/** Traccar 6.x peut sérialiser le décalage horaire sans deux-points (+0000), contrairement à l'ISO strict de Zod. */
export const traccarInstant = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})$/)
  .refine((value) => Number.isFinite(Date.parse(value)));
const calendarDay = z.iso.date().refine((day) => day >= earliestDay && day <= latestDay);

/** D'où vient une position : Traccar en source principale, Flespi en secours. */
export const positionSources = ['TRACCAR', 'FLESPI'] as const;

/** Champs utiles du JSON forwardé par Traccar ; le reste (dont vitesse, attributs et noms) est écarté par Zod. */
export const traccarForwardRequest = z.object({
  position: z.object({
    /** Identifiant numérique Traccar, jamais un identifiant de client ou d'équipement NextTransit. */
    deviceId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    /** Heure de mesure retenue ; la position reste liée au boîtier à cette heure. */
    fixTime: traccarInstant,
    /** Heure de réception par Traccar, si la source la fournit. */
    serverTime: traccarInstant.nullable().optional(),
    valid: z.boolean(),
    latitude: z.number(),
    longitude: z.number(),
  }),
});
export type TraccarForwardRequest = z.infer<typeof traccarForwardRequest>;

/** Signal léger stocké en file : les coordonnées sont relues dans l'API REST Traccar, pas persistées dans Redis. */
export const traccarForwardSignal = z.strictObject({
  traccarDeviceId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  fixTime: traccarInstant,
});
export type TraccarForwardSignal = z.infer<typeof traccarForwardSignal>;
/** §10.9. `TEST_ONLY` : positions marquées « essai », chez un client fictif, sans aucun effet métier. */
export const receptionModes = ['DISABLED', 'TEST_ONLY'] as const;

/** La file du worker qui va chercher les positions. */
export const positionQueueName = 'positions';

// ————— Demandes —————

export const trackQuery = z.strictObject({ day: calendarDay });
/** Poser un boîtier sur un équipement, désigné par son identifiant interne. S'il était ailleurs, l'ancienne période se ferme à la même heure. */
export const deviceAttachRequest = z.strictObject({ assetCode: textLine(textLimits.code), from: localDateTime });
/** `null` : le boîtier n'a jamais été sur cet équipement, la période est annulée. */
export const deviceDetachRequest = z.strictObject({ at: localDateTime.nullable() });

// ————— Réponses —————

const place = z.strictObject({ latitude: z.number(), longitude: z.number() });
const measured = place.extend({
  measuredAt: instant,
  source: z.enum(positionSources),
  /** Reçue en mode essai. */
  trial: z.boolean(),
});

export const positionsResponse = z.strictObject({
  mode: z.enum(receptionModes),
  /** L'heure du serveur : l'âge d'un signal ne dépend pas de l'horloge de l'appareil qui le lit. */
  now: instant,
  /** HYPOTHÈSE SD-42 : au-delà, un signal est ancien, et le trajet montre un trou. */
  silenceMinutes: z.number().int().positive(),
  refreshSeconds: z.number().int().positive(),
  /** Les équipements qui portent un boîtier, ou en ont porté un. */
  vehicles: z.array(
    z.strictObject({
      assetId: id<AssetId>(),
      code: z.string(),
      className: z.string(),
      site: z.strictObject({ id: id<OrgNodeId>(), name: z.string() }),
      /** `null` : le boîtier est encore dessus. */
      detachedAt: instant.nullable(),
      /** Dernier signe de vie, même sans position ; `null` : rien reçu depuis qu'il porte un boîtier. */
      lastSignalAt: instant.nullable(),
      /** Dernière position connue ; `null` : aucune, l'équipement reste montré sur son site. */
      position: measured.nullable(),
    }),
  ),
});

export const trackResponse = z.strictObject({
  assetId: id<AssetId>(),
  day: calendarDay,
  silenceMinutes: z.number().int().positive(),
  /** Positions reçues ce jour-là, avant d'en écarter pour le dessin. */
  received: z.number().int().nonnegative(),
  /** Dans l'ordre des mesures. `afterGap` : rien n'a été reçu juste avant, la ligne s'interrompt. */
  points: z.array(measured.extend({ afterGap: z.boolean() })),
});

const mapping = z.strictObject({
  id: id<DeviceMappingId>(),
  assetId: id<AssetId>(),
  assetCode: z.string(),
  from: instant,
  /** `null` : en cours. Égal à `from` : annulée. */
  to: instant.nullable(),
});
export const devicesResponse = z.strictObject({
  mode: z.enum(receptionModes),
  /** L'heure du serveur, comme pour les positions. */
  now: instant,
  devices: z.array(
    z.strictObject({
      id: id<DeviceId>(),
      /** Numéro du boîtier (IMEI). */
      ident: z.string(),
      assignedAt: instant,
      /** `null` : rien reçu, ou réception éteinte. */
      lastSignalAt: instant.nullable(),
      /** De la plus récente à la plus ancienne. La première, sans fin, est celle en cours. */
      periods: z.array(mapping),
    }),
  ),
});

export type PositionSource = (typeof positionSources)[number];
export type ReceptionMode = (typeof receptionModes)[number];
export type PositionsResponse = z.infer<typeof positionsResponse>;
export type VehiclePosition = PositionsResponse['vehicles'][number];
export type TrackResponse = z.infer<typeof trackResponse>;
export type TrackPoint = TrackResponse['points'][number];
export type DevicesResponse = z.infer<typeof devicesResponse>;
export type Device = DevicesResponse['devices'][number];
export type DeviceAttachRequest = z.infer<typeof deviceAttachRequest>;
export type DeviceDetachRequest = z.infer<typeof deviceDetachRequest>;
