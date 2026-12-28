// Pièces jointes comme preuves (mission 3.36, §30.8), avec la vraie base, le vrai stockage et le vrai antivirus : un
// fichier piégé est refusé, la position et l'appareil sortent des photos, un autre client n'ouvre rien, même avec
// l'adresse. Puis chaque règle tenue par la base, en SQL direct.
import { randomBytes, randomUUID } from 'node:crypto';
import { attachmentLinkResponse, attachmentsResponse, listLimits, type AttachmentTargetKind } from '@nexttransit/contracts';
import { checkAntivirus, FileStorage, type AntivirusSettings } from '@nexttransit/evidence';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayIn } from './decision-inputs.ts';
import { fakeAntivirus, maxFileBytes, pdfWith, photoOf, protectedPdf, startFileServices, trappedPdf } from './files.ts';
import { insert } from './fixture.ts';
import { call, fleetOf } from './fleet.ts';
import { startProduct, type Product } from './product.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let services: Awaited<ReturnType<typeof startFileServices>>;
let product: Product;
let admin: pg.Client;
let app: pg.Client;
let other: pg.Client;

type Person = Awaited<ReturnType<Product['signUp']>>;
interface Place {
  owner: Person;
  tenantId: string;
  site: string;
  secondSite: string;
  assetId: string;
  internalCode: string;
}
let mine: Place;
let theirs: Place;

async function placeOf(): Promise<Place> {
  const owner = await product.signUp();
  const fleet = await fleetOf(product, owner.cookie);
  await call(product, owner.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
  const { nodeId } = await call<{ nodeId: string }>(product, owner.cookie, 'POST', '/organization/sites', {
    parentId: fleet.entity.nodeId,
    code: 'AUTRE-DEPOT',
    name: 'Autre dépôt fictif',
  });
  const { active } = await call<{ active: { tenantId: string } }>(product, owner.cookie, 'GET', '/me');
  return { owner, tenantId: active.tenantId, site: fleet.site, secondSite: nodeId, assetId: fleet.assetId, internalCode: fleet.internalCode };
}

beforeAll(async () => {
  services = await startFileServices();
  product = await startProduct(undefined, services.files);
  admin = await product.database.connect();
  app = await product.database.connect('nt_app');
  other = await product.database.connect('nt_app');
  [mine, theirs] = [await placeOf(), await placeOf()];
}, 300_000);
afterAll(async () => {
  await (product as Product | undefined)?.stop();
  await (services as typeof services | undefined)?.stop();
});

// ————— Enregistrements à prouver —————

const defectOn = async ({ owner, assetId }: Place) => {
  const body = { severity: 'HIGH', description: 'Fuite sous le moteur', observedAt: '2026-12-02T08:00', immobilize: false };
  return (await call<{ defectId: string }>(product, owner.cookie, 'POST', `/assets/${assetId}/defects`, body)).defectId;
};
const orderOn = async ({ owner, assetId }: Place) => {
  const body = { kind: 'CORRECTIVE', description: 'Changer le joint', defectIds: [] };
  return (await call<{ workOrderId: string }>(product, owner.cookie, 'POST', `/assets/${assetId}/work-orders`, body)).workOrderId;
};
const expenseOn = async ({ owner, internalCode }: Place) => {
  const { categoryIds } = await call<{ categoryIds: string[] }>(product, owner.cookie, 'POST', '/expense-categories', {
    categories: [{ nature: 'OTHER', name: `Poste ${randomUUID()}` }],
  });
  const empty = ['currency', 'nodeId', 'contractCode', 'litres', 'fullTank', 'quantity', 'kmValue', 'hoursValue', 'supplier', 'invoiceNumber', 'periodic'];
  const { expenseId } = await call<{ expenseId: string }>(product, owner.cookie, 'POST', '/expenses', {
    ...Object.fromEntries(empty.map((name) => [name, null])),
    spentOn: '2026-12-02',
    categoryId: categoryIds[0],
    amount: '1500',
    assetCode: internalCode,
    acceptedIssues: [],
  });
  return expenseId;
};
const contractOn = async ({ owner, site }: Place) => {
  const code = `C-${randomUUID().slice(0, 8)}`;
  await call(product, owner.cookie, 'POST', '/third-parties', { code, name: `Client ${code}`, customer: true, supplier: false, legalNature: null });
  const { contractId } = await call<{ contractId: string }>(product, owner.cookie, 'POST', '/contracts', {
    code,
    kind: 'CONTRACT',
    title: 'Contrat fictif',
    nodeId: site,
    party: { side: 'CUSTOMER', code },
    startsOn: null,
    endsOn: null,
    agreedAmount: null,
    currency: null,
    signedOn: null,
    documentRef: null,
  });
  return contractId;
};
/** Un dossier sur un contrat, avec deux options ; rien ici ne suppose un équipement. */
const caseOn = async (place: Place) => {
  const { cookie } = place.owner;
  const contractId = await contractOn(place);
  const { caseId } = await call<{ caseId: string }>(product, cookie, 'POST', `/contracts/${contractId}/decision-cases`, {
    question: 'Faut-il le reconduire ?',
    dueAt: '2099-12-31T08:00',
  });
  for (const kind of ['INSPECT', 'DO_NOTHING']) {
    const option = { kind, summary: `Choix ${kind}`, consequences: 'Suite', estimatedCost: null, estimatedDelayHours: null };
    await call(product, cookie, 'POST', `/decision-cases/${caseId}/options`, option);
  }
  return caseId;
};
/** Un dossier sur un équipement : le chef d'atelier l'instruit, sans lire les dépenses. */
const assetCaseOn = async (place: Place) => {
  const { cookie } = place.owner;
  const defectId = await defectOn(place);
  await call(product, cookie, 'POST', `/defects/${defectId}/triage`, { severity: 'HIGH', reason: null });
  const body = { defectId, question: 'Réparer ou remplacer ?', dueAt: '2099-12-31T08:00' };
  return (await call<{ caseId: string }>(product, cookie, 'POST', `/assets/${place.assetId}/decision-cases`, body)).caseId;
};
const documentOn = async ({ owner, assetId }: Place) => {
  const type = { nature: 'INSURANCE', name: `Assurance ${randomUUID()}`, noticeDays: null };
  const { typeId } = await call<{ typeId: string }>(product, owner.cookie, 'POST', '/document-types', type);
  const body = { typeId, reference: 'FICTIF-1', issuer: null, validFrom: null, expiresOn: '2027-01-01', withoutExpiry: false };
  return (await call<{ documentId: string }>(product, owner.cookie, 'POST', `/assets/${assetId}/documents`, body)).documentId;
};
const prepare = (place: Place, caseId: string) =>
  call(product, place.owner.cookie, 'POST', `/decision-cases/${caseId}/status`, {
    to: 'PREPARED',
    reason: null,
    reliability: 'LOW',
    strength: 'WEAK',
    strengthReason: 'Un seul constat',
  });
interface CaseSheet {
  version: number;
  options: { id: string }[];
  owners: { membershipId: string }[];
  followUp: { actions: { id: string; version: number; status: string; proof: unknown }[] } | null;
}
const sheetOf = (place: Place, caseId: string) => call<CaseSheet>(product, place.owner.cookie, 'GET', `/decision-cases/${caseId}`);
const decide = async (place: Place, caseId: string) => {
  const { cookie } = place.owner;
  const limits = ['TENANT_ADMIN', 'EXECUTIVE', 'FLEET_MANAGER'].map((role) => ({ role, amount: null }));
  await call(product, cookie, 'POST', '/approval-limits', { limits });
  const sheet = await sheetOf(place, caseId);
  await call(product, cookie, 'POST', `/decision-cases/${caseId}/decision`, {
    kind: 'CHOICE',
    caseVersion: sheet.version,
    optionId: sheet.options[0]?.id,
    reason: 'Motif',
    expectedEffect: 'Effet',
    reviewOn: dayIn(30),
    exceptionReason: 'Seule au bureau',
    baseline: { kind: 'STATEMENT', statement: 'Départ' },
    confounders: null,
    action: { summary: 'Signer', ownerId: sheet.owners[0]?.membershipId, dueOn: dayIn(7) },
  });
  const action = (await sheetOf(place, caseId)).followUp?.actions[0];
  if (!action) throw new Error('Décision sans action');
  return action;
};

// ————— Gestes —————

interface Joined {
  nature?: string;
  fileName?: string;
  bytes?: Buffer;
}
const send = (person: { cookie: string }, target: AttachmentTargetKind, targetId: string, { nature = 'OTHER', fileName = 'preuve.pdf', bytes = pdfWith() }: Joined = {}) =>
  product.send('POST', '/attachments', { cookie: person.cookie, body: { target, targetId, nature, fileName, content: bytes.toString('base64') } });
const join = async (person: { cookie: string }, target: AttachmentTargetKind, targetId: string, more: Joined = {}) => {
  const answer = await send(person, target, targetId, more);
  if (answer.status !== 201) throw new Error(`Refus : ${String(answer.status)} ${answer.text}`);
  return (answer.json() as { attachmentId: string }).attachmentId;
};
const outcome = ({ status, text }: { status: number; text: string }) => {
  if (status < 300) return status;
  const { error, rule } = JSON.parse(text) as { error: string; rule?: string };
  return rule ?? `${String(status)} ${error}`;
};
const list = async (person: { cookie: string }, target: AttachmentTargetKind, targetId: string) =>
  attachmentsResponse.parse(await call(product, person.cookie, 'GET', `/attachments?target=${target}&targetId=${targetId}`));
const linkOf = async (person: { cookie: string }, id: string) =>
  attachmentLinkResponse.parse(await call(product, person.cookie, 'POST', `/attachments/${id}/link`)).path;
/** Les octets rendus par un lien, lus tels quels. */
const open = (person: { cookie: string }, path: string) => product.open(person.cookie, path);
const rowsOf = async (targetId: string) =>
  (await admin.query<{ storage_key: string }>('SELECT storage_key FROM evidence.attachment WHERE coalesce(defect_id, work_order_id, expense_id, case_id) = $1', [targetId])).rows;
const withdraw = (person: { cookie: string }, id: string, reason = 'Mauvais camion') =>
  product.send('POST', `/attachments/${id}/withdrawal`, { cookie: person.cookie, body: { reason } }).then(outcome);
/** Pose un état passé que le produit n'atteint qu'avec du temps ou d'autres personnes : les déclencheurs ne jugent pas. */
const forced = async (text: string, values: unknown[]) => {
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  await admin.query(text, values);
  await admin.query('COMMIT');
};
const memberOf = async (id: string) =>
  (await admin.query<{ id: string }>('SELECT created_by AS id FROM evidence.attachment WHERE id = $1', [id])).rows[0]?.id ?? '';
const stored = () => services.stored(mine.tenantId);
/** La fiche d'un fichier contrôlé, sans son enregistrement, pour écrire en SQL direct. */
const fileRow = (member: string) => ({
  tenant_id: mine.tenantId,
  nature: 'OTHER',
  file_name: 'preuve.pdf',
  mime_type: 'application/pdf',
  size_bytes: 1000,
  sha256: randomBytes(32).toString('hex'),
  storage_key: `${mine.tenantId}/${randomBytes(32).toString('hex')}`,
  scanned_with: 'Antivirus fictif',
  created_by: member,
});
const constraintOf = (error: unknown) => {
  const { constraint, code } = error as { constraint?: string; code?: string };
  return constraint ?? code ?? String(error);
};

describe('un fichier contrôlé avant d’être gardé', () => {
  it('un fichier piégé, protégé, déguisé ou trop lourd est refusé, et ne laisse aucune trace', async () => {
    const defect = await defectOn(mine);
    const before = await stored();
    const executable = Buffer.concat([Buffer.from('MZ'), randomBytes(100)]);
    const attempts: [Buffer, string][] = [
      [trappedPdf(), 'evidence.file_infected'],
      [protectedPdf(), 'evidence.file_protected'],
      [executable, 'evidence.file_type'],
      [Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>'), 'evidence.file_type'],
      [Buffer.from('<html><script>1</script>%PDF-1.4'), 'evidence.file_type'],
      [Buffer.alloc(0), 'evidence.file_empty'],
      [Buffer.concat([pdfWith(), Buffer.alloc(maxFileBytes)]), 'evidence.file_too_large'],
      [photoOf().subarray(0, 60), 'evidence.file_unreadable'],
    ];
    for (const [bytes, refusal] of attempts) {
      // Le nom ne trompe personne : c'est le contenu qui dit le type.
      expect(outcome(await send(mine.owner, 'DEFECT', defect, { bytes, fileName: 'photo.jpg' })), refusal).toBe(refusal);
    }
    expect(await rowsOf(defect)).toEqual([]);
    expect(await stored()).toEqual(before);
  });

  it('une photo perd la position et l’appareil, garde son image, et dit par quoi elle a été contrôlée', async () => {
    const defect = await defectOn(mine);
    const bytes = photoOf();
    expect(bytes.toString('latin1')).toMatch(/PHONE-X 9000.*GPS-36\.7538/s);
    const id = await join(mine.owner, 'DEFECT', defect, { nature: 'PHOTO', fileName: 'fuite.jpg', bytes });
    const opened = await open(mine.owner, await linkOf(mine.owner, id));
    expect(opened.status).toBe(200);
    // L'image elle-même est là, octet pour octet.
    expect(opened.bytes.includes(bytes.subarray(bytes.indexOf(Buffer.from([0xff, 0xc0]))))).toBe(true);
    for (const secret of ['PHONE', 'GPS', '36.75']) expect(opened.bytes.toString('latin1')).not.toContain(secret);
    expect(opened.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'content-disposition': "inline; filename*=UTF-8''fuite.jpg",
    });
    const { rows } = await admin.query<{ scanned_with: string; size_bytes: number; mime_type: string }>(
      'SELECT scanned_with, size_bytes, mime_type FROM evidence.attachment WHERE id = $1',
      [id],
    );
    expect(rows).toMatchObject([{ size_bytes: opened.bytes.length, mime_type: 'image/jpeg' }]);
    expect(rows[0]?.scanned_with).toMatch(/^ClamAV 1\.5\.5\/\d+$/);
  });

  it('un PDF se télécharge sous son nom et ne s’ouvre pas dans la page', async () => {
    const expense = await expenseOn(mine);
    const bytes = pdfWith();
    const id = await join(mine.owner, 'EXPENSE', expense, { nature: 'INVOICE', fileName: 'Facture d’été n°7.exe', bytes });
    const { headers, bytes: received } = await open(mine.owner, await linkOf(mine.owner, id));
    expect(received).toEqual(bytes);
    expect(headers['content-disposition']).toBe(`attachment; filename*=UTF-8''${encodeURIComponent('Facture d’été n°7.exe.pdf')}`);
  });

  it('sans antivirus, avec des signatures trop anciennes ou sans stockage, rien n’est gardé', async () => {
    const old = await fakeAntivirus('stream: OK', new Date(Date.now() - 10 * 86_400_000));
    const odd = await fakeAntivirus('stream: autre chose ERROR');
    const settings = (host: string, port: number, signatureMaxDays: number): AntivirusSettings => ({ host, port, timeoutSeconds: 5, signatureMaxDays });
    const verdict = (one: AntivirusSettings) => checkAntivirus(one).then(({ scannedWith }) => scannedWith, (error: unknown) => (error as Error).message);
    expect(await verdict(settings(old.host, old.port, 11))).toBe('ClamAV 1.5.5/28210');
    expect(await verdict(settings(old.host, old.port, 9))).toBe('Signatures de l’antivirus trop anciennes');
    expect(await verdict(settings('127.0.0.1', 1, 9))).toBe('Antivirus injoignable');
    const defect = await defectOn(mine);
    const working = { ...product.files };
    const nowhere = new FileStorage({ endpoint: 'http://127.0.0.1:1', accessKey: 'essai', secretKey: 'essai', timeoutSeconds: 5 });
    const id = await join(mine.owner, 'WORK_ORDER', await orderOn(mine));
    const link = await linkOf(mine.owner, id);
    try {
      for (const broken of [settings('127.0.0.1', 1, 9), settings(old.host, old.port, 9), settings(odd.host, odd.port, 9)]) {
        product.files.antivirus = broken;
        expect(outcome(await send(mine.owner, 'DEFECT', defect)), String(broken.port)).toBe('503 files_unavailable');
      }
      Object.assign(product.files, working, { storage: nowhere });
      expect(outcome(await send(mine.owner, 'DEFECT', defect))).toBe('503 files_unavailable');
      expect(outcome(await open(mine.owner, link))).toBe('503 files_unavailable');
    } finally {
      Object.assign(product.files, working);
      nowhere.close();
      await Promise.all([old.stop(), odd.stop()]);
    }
    expect((await open(mine.owner, link)).status).toBe(200);
    expect(await rowsOf(defect)).toEqual([]);
  });

  it('un fichier arrivé au stockage dont la réponse s’est perdue ne reste pas', async () => {
    const defect = await defectOn(mine);
    const { storage } = product.files;
    const before = await stored();
    const lossy = {
      put: async (...file: Parameters<FileStorage['put']>) => {
        await storage.put(...file);
        throw new Error('réponse perdue');
      },
      remove: (key: string) => storage.remove(key),
    };
    product.files.storage = lossy as unknown as FileStorage;
    try {
      expect((await send(mine.owner, 'DEFECT', defect)).status).toBe(500);
    } finally {
      product.files.storage = storage;
    }
    expect(await stored()).toEqual(before);
  });
});

describe('un autre client n’ouvre rien', () => {
  it('ni la liste, ni le fichier, ni son adresse signée, ni le stockage lui-même', async () => {
    const defect = await defectOn(theirs);
    const id = await join(theirs.owner, 'DEFECT', defect, { nature: 'PHOTO', fileName: 'secret.jpg', bytes: photoOf() });
    const path = await linkOf(theirs.owner, id);
    const denied = '403 access_denied';
    expect(outcome(await product.send('GET', `/attachments?target=DEFECT&targetId=${defect}`, { cookie: mine.owner.cookie }))).toBe(denied);
    expect(outcome(await product.send('POST', `/attachments/${id}/link`, { cookie: mine.owner.cookie }))).toBe(denied);
    expect(outcome(await send(mine.owner, 'DEFECT', defect))).toBe(denied);
    expect(outcome(await product.send('POST', `/attachments/${id}/withdrawal`, { cookie: mine.owner.cookie, body: { reason: 'Intrus' } }))).toBe(denied);
    // L'adresse complète, encore valable pour son titulaire.
    expect(outcome(await open(mine.owner, path))).toBe(denied);
    expect((await open(theirs.owner, path)).status).toBe(200);
    // Sans session, le lien ne vaut rien.
    expect((await product.send('GET', path)).status).toBe(401);
    // Dans le stockage : l'adresse exacte de l'objet, sans la clé.
    const key = (await rowsOf(defect))[0]?.storage_key ?? '';
    expect(await services.stored(theirs.tenantId)).toContain(key);
    for (const url of [key, '', `?prefix=${theirs.tenantId}`]) {
      expect((await fetch(`${services.files.storage.endpoint}/nexttransit-files/${url}`)).status, url).toBe(403);
    }
  });

  it('le lien ne vaut que pour cette personne, ce fichier et une minute, et suit les droits du moment', async () => {
    const defect = await defectOn(mine);
    const [id, neighbour] = [await join(mine.owner, 'DEFECT', defect), await join(mine.owner, 'DEFECT', defect)];
    const auditor = await product.colleague(mine.owner, 'AUDITOR');
    const denied = '403 access_denied';
    const path = await linkOf(auditor, id);
    expect((await open(auditor, path)).status).toBe(200);
    expect(outcome(await open(mine.owner, path))).toBe(denied);
    expect(outcome(await open(auditor, path.replace(id, neighbour)))).toBe(denied);
    const expires = /expires=(\d+)/.exec(path)?.[1] ?? '';
    expect(Number(expires) - Date.now() / 1000).toBeLessThanOrEqual(services.files.linkSeconds);
    expect(outcome(await open(auditor, path.replace(expires, String(Number(expires) + 3600))))).toBe(denied);
    // Expiré : la bonne signature d'une date passée.
    const working = product.files.linkSeconds;
    product.files.linkSeconds = -1;
    const past = await linkOf(auditor, id).finally(() => (product.files.linkSeconds = working));
    expect(outcome(await open(auditor, past))).toBe(denied);
    // Le rôle retiré, le lien encore valable n'ouvre plus rien.
    const { rows } = await admin.query<{ id: string }>(
      "SELECT id FROM iam.role_assignment WHERE tenant_id = $1 AND role_code = 'AUDITOR'",
      [mine.tenantId],
    );
    for (const row of rows) await call(product, mine.owner.cookie, 'POST', `/role-assignments/${row.id}/end`);
    expect(outcome(await open(auditor, path))).toBe(denied);
  });

  it('un fichier changé dans le stockage n’est plus rendu', async () => {
    const defect = await defectOn(mine);
    const id = await join(mine.owner, 'DEFECT', defect);
    const path = await linkOf(mine.owner, id);
    const key = (await rowsOf(defect))[0]?.storage_key ?? '';
    await product.files.storage.remove(key);
    expect(outcome(await open(mine.owner, path))).toBe('503 files_unavailable');
    await product.files.storage.put(key, pdfWith(), 'application/pdf');
    expect(outcome(await open(mine.owner, path))).toBe('503 files_unavailable');
  });
});

describe('selon les droits', () => {
  it('l’atelier joint ses photos, et n’atteint ni une dépense, ni un contrat, ni un dossier', async () => {
    const technician = await product.colleague(mine.owner, 'TECHNICIAN', mine.site);
    const [defect, order, expense, contract, decision] = [await defectOn(mine), await orderOn(mine), await expenseOn(mine), await contractOn(mine), await caseOn(mine)];
    const photo = () => ({ nature: 'PHOTO', fileName: 'photo.jpg', bytes: photoOf() });
    expect(outcome(await send(technician, 'DEFECT', defect, photo()))).toBe(201);
    expect(outcome(await send(technician, 'WORK_ORDER', order, { ...photo(), nature: 'PHOTO_AFTER' }))).toBe(201);
    for (const [target, targetId] of [['EXPENSE', expense], ['CONTRACT', contract], ['CASE', decision]] as const) {
      const file = await join(mine.owner, target, targetId, { nature: 'INVOICE' });
      expect(outcome(await send(technician, target, targetId, photo())), target).toBe('403 access_denied');
      expect(outcome(await product.send('GET', `/attachments?target=${target}&targetId=${targetId}`, { cookie: technician.cookie })), target).toBe('403 access_denied');
      expect(outcome(await product.send('POST', `/attachments/${file}/link`, { cookie: technician.cookie })), target).toBe('403 access_denied');
    }
    // Aucun montant ne passe par un enregistrement que l'atelier lit : ni facture ni devis.
    for (const nature of ['INVOICE', 'QUOTE', 'SIGNED_DOCUMENT']) {
      expect(outcome(await send(mine.owner, 'WORK_ORDER', order, { nature })), nature).toBe('evidence.nature_refused');
    }
    expect(outcome(await send(mine.owner, 'DEFECT', defect, { nature: 'PHOTO_AFTER' }))).toBe('evidence.nature_refused');
    expect(outcome(await send(mine.owner, 'WORK_ORDER', order, { nature: 'PHOTO' }))).toBe('evidence.photo_expected');
    // Un rôle borné à un autre dépôt n'atteint rien de celui-ci.
    const elsewhere = await product.colleague(mine.owner, 'TECHNICIAN', mine.secondSite);
    expect(outcome(await send(elsewhere, 'DEFECT', defect, photo()))).toBe('403 access_denied');
    // Qui lit sans agir lit, et ne joint pas.
    const auditor = await product.colleague(mine.owner, 'AUDITOR');
    expect(await list(auditor, 'DEFECT', defect)).toMatchObject({ canAdd: false, items: [{ nature: 'PHOTO', canWithdraw: false, addedBy: 'Collègue' }] });
    expect(outcome(await send(auditor, 'DEFECT', defect, photo()))).toBe('403 access_denied');
  });

  it('le chef d’atelier instruit un dossier sans lire ni joindre une facture ou un devis, et l’écran le dit', async () => {
    const chief = await product.colleague(mine.owner, 'WORKSHOP_MANAGER', mine.site);
    const decision = await assetCaseOn(mine);
    const quote = await join(mine.owner, 'CASE', decision, { nature: 'QUOTE' });
    const link = await linkOf(mine.owner, quote);
    expect(await list(chief, 'CASE', decision)).toMatchObject({ canAdd: true, items: [], pricesHidden: true, natures: ['SIGNED_DOCUMENT', 'PHOTO', 'OTHER'] });
    expect(outcome(await product.send('POST', `/attachments/${quote}/link`, { cookie: chief.cookie }))).toBe('403 access_denied');
    expect(outcome(await open(chief, link))).toBe('403 access_denied');
    expect(await withdraw(chief, quote)).toBe('403 access_denied');
    for (const nature of ['QUOTE', 'INVOICE']) expect(outcome(await send(chief, 'CASE', decision, { nature })), nature).toBe('403 access_denied');
    const photo = await join(chief, 'CASE', decision, { nature: 'PHOTO', fileName: 'photo.jpg', bytes: photoOf() });
    expect((await list(chief, 'CASE', decision)).items.map(({ id }) => id)).toEqual([photo]);
    expect(await list(mine.owner, 'CASE', decision)).toMatchObject({ pricesHidden: false, items: [{ id: photo }, { id: quote }] });
  });

  it('se retire par son auteur ou par qui gère, avec un motif ; la fiche reste, le fichier ne s’ouvre plus', async () => {
    const [technician, second] = [await product.colleague(mine.owner, 'TECHNICIAN'), await product.colleague(mine.owner, 'TECHNICIAN')];
    const defect = await defectOn(mine);
    const bytes = pdfWith();
    const id = await join(technician, 'DEFECT', defect, { bytes });
    const path = await linkOf(technician, id);
    expect(outcome(await send(technician, 'DEFECT', defect, { bytes }))).toBe('evidence.file_exists');
    expect(await withdraw(second, id)).toBe('403 access_denied');
    expect(await withdraw(technician, id, '  ')).toBe('400 invalid_request');
    expect(await withdraw(technician, id)).toBe(204);
    expect(await withdraw(technician, id)).toBe('evidence.file_withdrawn');
    expect(outcome(await open(technician, path))).toBe('evidence.file_withdrawn');
    expect(outcome(await product.send('POST', `/attachments/${id}/link`, { cookie: technician.cookie }))).toBe('evidence.file_withdrawn');
    // Retiré par erreur, il se joint de nouveau ; et qui gère retire celui d'un autre.
    const again = await join(technician, 'DEFECT', defect, { bytes });
    expect(await withdraw(mine.owner, again, 'Photo floue')).toBe(204);
    const { items } = await list(second, 'DEFECT', defect);
    expect(items.map(({ withdrawn }) => withdrawn?.reason)).toEqual(['Photo floue', 'Mauvais camion']);
  });

  it('ni le nom du fichier, ni sa clé, ni le motif n’entrent dans le journal d’audit ; dépôt et lecture vont au carnet', async () => {
    const defect = await defectOn(mine);
    const id = await join(mine.owner, 'DEFECT', defect, { fileName: 'permis de NOM-FICTIF.pdf' });
    await open(mine.owner, await linkOf(mine.owner, id));
    await call(product, mine.owner.cookie, 'POST', `/attachments/${id}/withdrawal`, { reason: 'Au nom de NOM-FICTIF' });
    const { rows: audit } = await admin.query<{ line: string }>('SELECT to_jsonb(a)::text AS line FROM ops.audit_log a WHERE to_jsonb(a)::text LIKE $1', [`%${id}%`]);
    expect(audit).toHaveLength(2);
    const key = (await rowsOf(defect))[0]?.storage_key ?? '';
    for (const { line } of audit) {
      expect(line).not.toContain('NOM-FICTIF');
      expect(line).not.toContain(key);
    }
    const { rows: log } = await admin.query<{ line: string }>('SELECT to_jsonb(p)::text AS line FROM privacy.processing_activity_log p WHERE to_jsonb(p)::text LIKE $1', [`%${id}%`]);
    expect(log.map(({ line }) => /COLLECT|READ/.exec(line)?.[0]).sort()).toEqual(['COLLECT', 'READ']);
  });
});

describe('ce que la base tient', () => {
  it('un enregistrement clos ne reçoit plus rien', async () => {
    const { owner } = mine;
    const [defect, order, expense, contract, paper] = [await defectOn(mine), await orderOn(mine), await expenseOn(mine), await contractOn(mine), await documentOn(mine)];
    await call(product, owner.cookie, 'POST', `/documents/${paper}/withdrawal`, { reason: 'Mauvaise saisie' });
    await call(product, owner.cookie, 'POST', `/defects/${defect}/reject`, { reason: 'Rien vu' });
    await call(product, owner.cookie, 'POST', `/work-orders/${order}/status`, { to: 'CANCELLED', reason: 'Doublon' });
    await call(product, owner.cookie, 'POST', `/expenses/${expense}/cancel`, { reason: 'Doublon' });
    const { version } = (await call<{ contract?: { version: number }; version?: number }>(product, owner.cookie, 'GET', `/contracts/${contract}`)) as { version: number };
    await call(product, owner.cookie, 'POST', `/contracts/${contract}/status`, { closed: true, version });
    const before = await stored();
    for (const [target, id] of [['DEFECT', defect], ['WORK_ORDER', order], ['EXPENSE', expense], ['CONTRACT', contract], ['ASSET_DOCUMENT', paper]] as const) {
      expect((await list(owner, target, id)).canAdd, target).toBe(false);
      expect(outcome(await send(owner, target, id)), target).toBe('evidence.record_closed');
    }
    // Refusé avant même d'être lu : un fichier piégé reçoit la même réponse.
    expect(outcome(await send(owner, 'DEFECT', defect, { bytes: trappedPdf() }))).toBe('evidence.record_closed');
    expect(await stored()).toEqual(before);
  });

  it('un dossier prêt ne change plus ; décidé, son fichier prouve une action, une seule fois joint', async () => {
    const { owner } = mine;
    const decision = await caseOn(mine);
    const quote = await join(owner, 'CASE', decision, { nature: 'QUOTE', fileName: 'devis.pdf' });
    const withdrawal = { reason: 'Erreur' };
    // Retiré avant la décision : elle ne le cite pas.
    expect(await withdraw(owner, await join(owner, 'CASE', decision))).toBe(204);
    await prepare(mine, decision);
    expect(outcome(await send(owner, 'CASE', decision))).toBe('evidence.record_closed');
    expect(outcome(await product.send('POST', `/attachments/${quote}/withdrawal`, { cookie: owner.cookie, body: withdrawal }))).toBe('evidence.record_closed');
    expect(await list(owner, 'CASE', decision)).toMatchObject({ canAdd: false, items: [{ id: quote, canWithdraw: false }, { withdrawn: { reason: 'Mauvais camion' } }] });
    const action = await decide(mine, decision);
    // La décision garde la liste des fichiers qu'elle avait sous les yeux.
    const { rows } = await admin.query<{ inputs: { schema: string; attachments: { id: string; sha256: string }[] } }>(
      'SELECT inputs FROM decision.decision WHERE case_id = $1',
      [decision],
    );
    expect(rows[0]?.inputs).toMatchObject({ attachments: [{ id: quote, nature: 'QUOTE' }] });
    expect(rows[0]?.inputs.attachments[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows[0]?.inputs)).not.toContain('devis.pdf');

    const prove = (attachmentId: string) =>
      product.send('POST', `/decision-actions/${action.id}/changes`, {
        cookie: owner.cookie,
        body: { to: 'DONE', version: action.version, note: null, proof: { kind: 'FILE', attachmentId, doneOn: dayIn(0) } },
      });
    const [signed, removed, elsewhere] = [
      await join(owner, 'CASE', decision, { nature: 'SIGNED_DOCUMENT', fileName: 'avenant signé.pdf' }),
      await join(owner, 'CASE', decision),
      await join(owner, 'CASE', await caseOn(mine)),
    ];
    await call(product, owner.cookie, 'POST', `/attachments/${removed}/withdrawal`, withdrawal);
    const foreign = await join(theirs.owner, 'CASE', await caseOn(theirs));
    // Le devis que la décision cite doit pouvoir se relire.
    expect(await withdraw(owner, quote)).toBe('evidence.file_kept');
    // Joint avant la décision, retiré ou joint à un autre dossier : aucun ne prouve cette action.
    for (const wrong of [quote, removed, elsewhere]) expect(outcome(await prove(wrong)), wrong).toBe('decision.action_proof');
    // Le fichier d'un autre client répond comme un fichier qui n'existe pas.
    for (const wrong of [foreign, randomUUID()]) expect(outcome(await prove(wrong)), wrong).toBe('403 access_denied');
    const { files } = await call<{ files: { id: string }[] }>(product, owner.cookie, 'GET', `/decision-actions/${action.id}/proofs`);
    expect(files.map(({ id }) => id)).toEqual([signed]);
    expect(outcome(await prove(signed))).toBe(204);
    expect((await sheetOf(mine, decision)).followUp?.actions[0]).toMatchObject({ status: 'DONE', proof: { kind: 'FILE', attachmentId: signed } });
    expect(await withdraw(owner, signed)).toBe('evidence.file_kept');
    expect((await list(owner, 'CASE', decision)).items.filter(({ canWithdraw }) => canWithdraw)).toEqual([]);

    // Le résultat final clôt le suivi : un fichier envoyé au même moment attend, puis se refuse.
    await forced('UPDATE decision.decision SET review_on = $2 WHERE case_id = $1', [decision, dayIn(0)]);
    const { rows: decided } = await admin.query<{ id: string }>('SELECT id FROM decision.decision WHERE case_id = $1', [decision]);
    const member = await memberOf(signed);
    const refused = await race(
      admin,
      (hold) =>
        inTenant(app, mine.tenantId, async () => {
          await app.query(
            `INSERT INTO decision.outcome (tenant_id, case_id, decision_id, result, observation, reviewed_by) VALUES ($1, $2, $3, 'NOT_MEASURABLE', 'x', $4)`,
            [mine.tenantId, decision, decided[0]?.id, member],
          );
          await hold();
        }),
      () => inTenant(other, mine.tenantId, () => insert(other, 'evidence.attachment', { ...fileRow(member), case_id: decision })).then(() => 'accepté', constraintOf),
    );
    expect(refused).toBe('attachment_target_closed');
    expect(outcome(await send(owner, 'CASE', decision))).toBe('evidence.record_closed');
  });

  it(`au plus ${String(listLimits.attachments)} fichiers par enregistrement, même envoyés en même temps`, async () => {
    const defect = await defectOn(mine);
    const member = (await admin.query<{ id: string }>('SELECT reported_by AS id FROM maintenance.defect WHERE id = $1', [defect])).rows[0]?.id ?? '';
    const row = () => ({ ...fileRow(member), defect_id: defect });
    await inTenant(app, mine.tenantId, async () => {
      for (let count = 1; count < listLimits.attachments; count += 1) await insert(app, 'evidence.attachment', row());
    });
    const refused = await race(
      admin,
      (hold) =>
        inTenant(app, mine.tenantId, async () => {
          await insert(app, 'evidence.attachment', row());
          await hold();
        }),
      () => inTenant(other, mine.tenantId, () => insert(other, 'evidence.attachment', row())).then(() => 'accepté', constraintOf),
    );
    expect(refused).toBe('attachment_count');
    expect(outcome(await send(mine.owner, 'DEFECT', defect))).toBe('evidence.too_many');
  });

  it('un fichier envoyé pendant une annulation attend, puis se refuse', async () => {
    const order = await orderOn(mine);
    const { rows } = await admin.query<{ id: string }>('SELECT proposed_by AS id FROM maintenance.work_order WHERE id = $1', [order]);
    const member = rows[0]?.id ?? '';
    const refused = await race(
      admin,
      (hold) =>
        inTenant(app, mine.tenantId, async () => {
          await app.query("UPDATE maintenance.work_order SET status = 'CANCELLED', status_by = $2, status_reason = 'Doublon' WHERE id = $1", [order, member]);
          await hold();
        }),
      () => inTenant(other, mine.tenantId, () => insert(other, 'evidence.attachment', { ...fileRow(member), work_order_id: order })).then(() => 'accepté', constraintOf),
    );
    expect(refused).toBe('attachment_target_closed');
  });

  it('la photo d’un ordre signé ne se retire plus, même par son auteur', async () => {
    const order = await orderOn(mine);
    const technician = await product.colleague(mine.owner, 'TECHNICIAN');
    const photo = await join(technician, 'WORK_ORDER', order, { nature: 'PHOTO_AFTER', fileName: 'photo.jpg', bytes: photoOf() });
    expect(await list(technician, 'WORK_ORDER', order)).toMatchObject({ items: [{ canWithdraw: true }] });
    await forced("UPDATE maintenance.work_order SET status = 'CLOSED', closed_at = now() WHERE id = $1", [order]);
    expect(await list(technician, 'WORK_ORDER', order)).toMatchObject({ canAdd: false, items: [{ canWithdraw: false }] });
    for (const person of [technician, mine.owner]) expect(await withdraw(person, photo)).toBe('evidence.file_kept');
  });

  it('chaque dépôt et chaque retrait attend qui change l’enregistrement au même moment', async () => {
    const [expense, contract, paper, defect, order, decision] = [await expenseOn(mine), await contractOn(mine), await documentOn(mine), await defectOn(mine), await orderOn(mine), await caseOn(mine)];
    const [photo, note] = [await join(mine.owner, 'WORK_ORDER', order), await join(mine.owner, 'CASE', decision)];
    const member = await memberOf(note);
    const add = (column: string, id: string) => () => insert(other, 'evidence.attachment', { ...fileRow(member), [column]: id });
    const remove = (id: string) => () => other.query("UPDATE evidence.attachment SET withdrawn_by = $2, withdrawn_reason = 'x' WHERE id = $1", [id, member]);
    const steps: [string, string, () => Promise<unknown>][] = [
      ['assets.expense', expense, add('expense_id', expense)],
      ['commercial.contract', contract, add('contract_id', contract)],
      ['assets.asset_document', paper, add('asset_document_id', paper)],
      ['maintenance.defect', defect, add('defect_id', defect)],
      ['maintenance.work_order', order, add('work_order_id', order)],
      ['decision.control_case', decision, add('case_id', decision)],
      ['maintenance.work_order', order, remove(photo)],
      ['decision.control_case', decision, remove(note)],
    ];
    for (const [table, id, work] of steps) {
      await admin.query('BEGIN');
      // Le verrou d'une simple modification : la clé étrangère seule ne l'attendrait pas.
      await admin.query(`SELECT FROM ${table} WHERE id = $1 FOR NO KEY UPDATE`, [id]);
      const refused = await inTenant(other, mine.tenantId, async () => {
        await other.query("SET LOCAL lock_timeout = '100ms'");
        await work();
      }).then(() => 'accepté', constraintOf);
      await admin.query('ROLLBACK');
      expect(refused, table).toBe('55P03');
    }
  });

  it('en SQL direct : ni accès support, ni autre auteur, ni fiche réécrite, ni clé d’un autre client', async () => {
    const defect = await defectOn(mine);
    const id = await join(mine.owner, 'DEFECT', defect);
    const { rows } = await admin.query<{ id: string }>('SELECT created_by AS id FROM evidence.attachment WHERE id = $1', [id]);
    const member = rows[0]?.id ?? '';
    const as = (kind: string, actor: string, work: () => Promise<unknown>) =>
      inTenant(app, mine.tenantId, async () => {
        await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, actor]);
        await work();
      }).then(() => 'accepté', constraintOf);
    const added = (more: Record<string, unknown> = {}) => () => insert(app, 'evidence.attachment', { ...fileRow(member), defect_id: defect, ...more });
    expect(await as('SUPPORT', '', added())).toBe('attachment_support');
    expect(await as('USER', randomUUID(), added())).toBe('attachment_actor');
    expect(await as('USER', member, added({ storage_key: `${theirs.tenantId}/${'a'.repeat(64)}` }))).toBe('attachment_check');
    expect(await as('USER', member, added({ defect_id: null }))).toBe('attachment_one_target');
    expect(await as('USER', member, added({ mime_type: 'text/html' }))).toBe('attachment_mime_type_check');
    expect(await as('USER', member, added({ sha256: 'A'.repeat(64) }))).toBe('attachment_sha256_check');
    for (const name of ['', '../x.pdf', 'a\nb.pdf']) expect(await as('USER', member, added({ file_name: name })), name).toBe('attachment_file_name_check');
    const withdrawn = (set: string, values: unknown[] = []) => () => app.query(`UPDATE evidence.attachment SET ${set} WHERE id = $1`, [id, ...values]);
    expect(await as('USER', member, withdrawn("withdrawn_reason = 'x'"))).toBe('attachment_withdrawn_check');
    expect(await as('USER', member, withdrawn('withdrawn_by = $2', [member]))).toBe('attachment_withdrawn_check');
    expect(await as('USER', member, withdrawn("withdrawn_by = $2, withdrawn_reason = 'x'", [randomUUID()]))).toBe('attachment_actor');
    expect(await as('USER', member, added({ nature: 'QUOTE' }))).toBe('attachment_nature');
    for (const change of ["sha256 = repeat('a', 64)", "file_name = 'autre.pdf'", 'withdrawn_at = NULL']) {
      expect(await as('USER', member, () => app.query(`UPDATE evidence.attachment SET ${change} WHERE id = $1`, [id])), change).toBe('42501');
    }
  });
});
