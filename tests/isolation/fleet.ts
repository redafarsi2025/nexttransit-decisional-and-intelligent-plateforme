// Un parc fictif, créé par l'API comme le fait l'écran : entité juridique, site, classe, actif, relevé, source et lot.
import { randomUUID } from 'node:crypto';
import type { Product } from './product.ts';

const code = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

/** Un fichier CSV en base64, tel que l'écran l'envoie. */
export const csv = (lines: string[]) => Buffer.from(`${lines.join('\r\n')}\r\n`, 'utf8').toString('base64');

export async function call<T>(product: Product, cookie: string, method: 'GET' | 'POST', url: string, body?: unknown) {
  const answer = await product.send(method, url, { cookie, ...(body !== undefined && { body }) });
  if (answer.status >= 300) throw new Error(`${method} ${url} : ${String(answer.status)} ${answer.text}`);
  return (answer.text === '' ? null : answer.json()) as T;
}

export interface Fleet {
  entity: { nodeId: string; legalEntityId: string };
  site: string;
  classId: string;
  assetId: string;
  internalCode: string;
  sourceId: string;
  batchId: string;
  recordId: string;
}

/** Tout ce que l'administrateur `cookie` crée pour un parc d'un actif, avec un lot contrôlé d'une ligne. */
export async function fleetOf(product: Product, cookie: string): Promise<Fleet> {
  const entity = await call<Fleet['entity']>(product, cookie, 'POST', '/organization/legal-entities', {
    code: code('ENT'),
    name: 'Entité fictive',
  });
  const { nodeId: site } = await call<{ nodeId: string }>(product, cookie, 'POST', '/organization/sites', {
    parentId: entity.nodeId,
    code: code('DEP'),
    name: 'Dépôt fictif',
  });
  const { classId } = await call<{ classId: string }>(product, cookie, 'POST', '/asset-classes', {
    code: code('PORTEUR').replace('-', '_'),
    name: 'Porteur fictif',
    meters: [
      { kind: 'KM', maxDailyUsage: '1000' },
      { kind: 'HOURS', maxDailyUsage: null },
    ],
    requiredIdentifiers: ['REGISTRATION'],
  });
  const internalCode = code('CAM');
  const { assetId } = await call<{ assetId: string }>(product, cookie, 'POST', '/assets', {
    siteNodeId: site,
    classId,
    internalCode,
    identifiers: { REGISTRATION: code('IMM'), CHASSIS: null, SERIAL_NUMBER: null },
    make: null,
    model: null,
    modelYear: null,
    commissionedOn: null,
    readings: [{ kind: 'KM', value: '1000', readAt: '2026-12-01T08:00' }],
  });
  const { sourceId } = await call<{ sourceId: string }>(product, cookie, 'POST', '/import/sources', {
    name: 'Tableur fictif',
    sourceLevel: 'N0',
  });
  const { batchId } = await call<{ batchId: string }>(product, cookie, 'POST', '/import/batches', {
    sourceId,
    kind: 'METER_READING',
    legalEntityId: entity.legalEntityId,
    siteNodeId: site,
    fileName: 'releves.csv',
    content: csv(['actif;date;km', `${internalCode};02/12/2026 08:00;1100`]),
  });
  const { items: [record] } = await call<{ items: { id: string }[] }>(product, cookie, 'GET', `/import/batches/${batchId}/records`);
  return { entity, site, classId, assetId, internalCode, sourceId, batchId, recordId: record?.id ?? '' };
}
