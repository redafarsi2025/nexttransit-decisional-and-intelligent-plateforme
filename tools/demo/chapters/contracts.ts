// Les clients, fournisseurs, contrats et chantiers : deux fichiers publiés, des fiches confirmées par la direction sauf
// une, laissée au prospect, et un dossier de décision ouvert depuis un contrat.
import { historyDays } from '../calendar.ts';
import { frenchDate, importFile, type Chapter, type Stage, type Story } from '../story.ts';
import { cite, submit, weigh } from './decisions.ts';

interface Listed {
  items: { id: string; code: string }[];
}

/** Les fiches d'abord : les dépenses qui citent un contrat arrivent ensuite. */
async function* records(stage: Stage): Story {
  const { sector, calendar, post, get } = stage;
  const { customers, contracts: all, suppliers, entity } = sector;
  yield [historyDays + 1, '10:30'];
  await importFile(stage, 'admin', {
    kind: 'THIRD_PARTY',
    site: null,
    name: `clients-et-fournisseurs-${entity.code.toLowerCase()}.csv`,
    columns: [
      ['Code', 'party_code'],
      ['Nom', 'name'],
      ['Client', 'is_customer'],
      ['Fournisseur', 'is_supplier'],
      ['Personne physique', 'is_individual'],
    ],
    rows: [
      ...customers.map(({ code, name }) => [code, name, 'oui', 'non', 'non']),
      ...Object.values(suppliers).map((name, index) => [`DEMO-FR-0${String(index + 1)}`, name, 'non', 'oui', 'non']),
    ],
  });
  await importFile(stage, 'admin', {
    kind: 'CONTRACT',
    site: null,
    name: `contrats-et-chantiers-${entity.code.toLowerCase()}.csv`,
    columns: [
      ['Code', 'contract_code'],
      ['Intitulé', 'title'],
      ['Chantier', 'is_worksite'],
      ['Client', 'customer_code'],
      ['Site', 'site_code'],
      ['Début', 'starts_on'],
      ['Fin', 'ends_on'],
      ['Montant', 'amount'],
      ['Signé le', 'signed_on'],
      ['Référence', 'document_ref'],
    ],
    rows: all.map((one, index) => [
      one.code,
      one.title,
      one.kind === 'WORKSITE' ? 'oui' : 'non',
      one.customer,
      one.site,
      frenchDate(calendar.day(one.startedAgo)),
      frenchDate(calendar.day(-one.endsIn)),
      one.amount,
      frenchDate(calendar.day(one.startedAgo + 12)),
      `Contrat signé démo n° ${String(index + 1)}`,
    ]),
  });

  yield [historyDays + 1, '15:20'];
  const { items } = await get<Listed>('direction', '/contracts');
  for (const { code } of all.slice(0, -1)) {
    const url = `/contracts/${items.find((item) => item.code === code)?.id ?? ''}`;
    const { version } = await get<{ version: number }>('direction', url);
    await post('direction', `${url}/confirmation`, { version });
  }
}

/** Un contrat qui se termine bientôt : le directeur financier prépare le choix, la direction décide. */
async function* renewal(stage: Stage): Story {
  const { sector, calendar, post, get } = stage;
  const { texts } = sector;
  yield [1, '14:10'];
  const { items } = await get<Listed>('finances', '/contracts');
  const contractId = items.find(({ code }) => code === sector.contracts[0]?.code)?.id ?? '';
  const { caseId } = await post<{ caseId: string }>('finances', `/contracts/${contractId}/decision-cases`, {
    question: texts.contractQuestion,
    dueAt: calendar.moment(-14, '12:00'),
  });
  const url = `/decision-cases/${caseId}`;
  const unknown = { estimatedCost: null, estimatedDelayHours: null };
  await weigh(
    stage,
    url,
    texts.contractFact,
    [
      { kind: 'ACT', summary: texts.contractAct, consequences: texts.contractActConsequences, ...unknown },
      {
        kind: 'INSPECT',
        summary: 'Relire d’abord toutes les dépenses rattachées',
        consequences: 'Quelques jours de plus avant de répondre au client.',
        ...unknown,
      },
      { kind: 'DO_NOTHING', summary: 'Laisser aller jusqu’à la date de fin', consequences: texts.contractStop, ...unknown },
    ],
    'finances',
  );
  await cite(stage, 'finances', url, ['DP-01']);
  yield [1, '15:00'];
  await submit(stage, 'finances', url, 'MEDIUM', 'MEDIUM', 'Les dépenses rattachées sont connues ; la réponse du client ne l’est pas.');
}

export const contracts: Chapter = (stage) => [records(stage), renewal(stage)];
