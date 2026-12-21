import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { eventCatalog, eventPayloads, moduleNames, newEventSchema, payloadJsonSchemas } from './event-catalog.js';

const uuid = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const reading = {
  event_type: 'MeterReadingRecorded',
  schema_version: 1,
  idempotency_key: 'releve-1',
  occurred_at: '2026-12-20T08:00:00Z',
  legal_entity_id: null,
  org_scope: null,
  source_module: 'assets',
  aggregate_type: 'meter_reading',
  aggregate_id: uuid(1),
  aggregate_version: 1,
  actor_id: uuid(2),
  system_actor: null,
  actor_role: null,
  source_channel: 'mobile',
  correlation_id: uuid(3),
  causation_id: null,
  workflow_id: null,
  source_record_id: null,
  source_level: 'N0',
  ingestion_batch_id: null,
  evidence_ids: [],
  quality_status: null,
  payload: {
    assetId: uuid(4),
    assetMeterId: uuid(5),
    value: '125430.5',
    unitCode: 'KM',
    readAt: '2026-12-20T07:55:00Z',
    correctsId: null,
  },
};

describe('catalogue des événements', () => {
  it('accepte un événement de son module, avec le contenu de sa version', () => {
    expect(newEventSchema.parse(reading)).toEqual(reading);
  });

  it.each([
    ['un type absent du catalogue', { event_type: 'AssetTeleported' }],
    ['un type publié par un autre module', { source_module: 'maintenance' }],
    ['une version sans contenu défini', { schema_version: 2 }],
    ['un champ de contenu inconnu', { payload: { ...reading.payload, driverName: 'X' } }],
    ['une valeur en nombre flottant', { payload: { ...reading.payload, value: 125430.5 } }],
    ['une valeur trop précise pour être exacte', { payload: { ...reading.payload, value: '1.1234567' } }],
    ['un client écrit par le module', { tenant_id: uuid(9) }],
    ['un identifiant choisi par le module', { event_id: uuid(9) }],
    ['deux acteurs', { system_actor: 'planificateur' }],
  ])('refuse %s', (_case, change) => {
    expect(newEventSchema.safeParse({ ...reading, ...change }).success).toBe(false);
  });

  it('chaque type appartient à un module connu, et chaque contenu à un type du catalogue', () => {
    for (const { module } of Object.values(eventCatalog)) expect(moduleNames).toContain(module);
    for (const type of Object.keys(eventPayloads)) expect(Object.keys(eventCatalog)).toContain(type);
  });

  it('une version verrouillée ne change pas, ne disparaît pas, et toute version est verrouillée', () => {
    const lock = JSON.parse(
      readFileSync(new URL('../events.lock.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown>;
    const current = payloadJsonSchemas();
    // Un écart ici : créer une nouvelle version, puis lancer « pnpm build && pnpm events:lock ».
    for (const [key, schema] of Object.entries(lock)) expect(current[key], key).toEqual(schema);
    expect(Object.keys(current).sort()).toEqual(Object.keys(lock).sort());
  });
});
