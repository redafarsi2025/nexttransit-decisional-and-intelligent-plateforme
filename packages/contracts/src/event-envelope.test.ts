import { describe, expect, it } from 'vitest';
import { eventEnvelopeSchema } from './event-envelope.js';

const uuid = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

const valid = {
  event_id: uuid(1),
  event_type: 'TenantCreated',
  schema_version: 1,
  idempotency_key: 'essai-1',
  occurred_at: '2026-12-20T08:00:00Z',
  recorded_at: '2026-12-20T08:00:01Z',
  published_at: null,
  tenant_id: uuid(2),
  legal_entity_id: null,
  org_scope: null,
  source_module: 'identity',
  aggregate_type: 'tenant',
  aggregate_id: uuid(2),
  aggregate_version: 1,
  actor_id: uuid(3),
  system_actor: null,
  actor_role: null,
  source_channel: 'web',
  correlation_id: uuid(4),
  causation_id: null,
  workflow_id: null,
  source_record_id: null,
  source_level: null,
  ingestion_batch_id: null,
  evidence_ids: [],
  quality_status: null,
  payload: {},
};

describe("enveloppe d'événement", () => {
  it('accepte un événement complet', () => {
    expect(eventEnvelopeSchema.parse(valid)).toEqual(valid);
  });

  it.each(Object.keys(valid))('refuse un événement sans %s', (field) => {
    const incomplete = Object.fromEntries(Object.entries(valid).filter(([key]) => key !== field));
    expect(eventEnvelopeSchema.safeParse(incomplete).success).toBe(false);
  });

  it.each([
    ['un client qui n’est pas un uuid', { tenant_id: 'client-a' }],
    ['une heure sans fuseau', { occurred_at: '2026-12-20T08:00:00' }],
    ['une heure locale', { occurred_at: '2026-12-20T09:00:00+01:00' }],
    ['deux acteurs', { system_actor: 'planificateur' }],
    ['aucun acteur', { actor_id: null }],
    ['un canal inconnu', { source_channel: 'fax' }],
    ['un niveau de source inconnu', { source_level: 'N4' }],
    ['un champ inconnu', { tenantId: uuid(9) }],
  ])('refuse %s', (_case, change) => {
    expect(eventEnvelopeSchema.safeParse({ ...valid, ...change }).success).toBe(false);
  });
});
