// Une histoire est une suite de gestes datés. Les histoires de tous les chapitres se jouent ensemble, dans l'ordre du
// temps : les numéros d'ordres et de dossiers se suivent alors comme chez un vrai client.
import type { AttachmentTargetKind } from '@nexttransit/contracts';
import type { Calendar } from './calendar.ts';
import type { DemoFile } from './files.ts';
import type { DemoSector } from './sectors.ts';
import type { OpenTenant } from './session.ts';
import type { Usage } from './usage.ts';

/** « Il y a tant de jours, à telle heure » : ce qui suit ce `yield`, jusqu'au prochain, se passe à ce moment-là. */
export type Moment = readonly [daysAgo: number, time: string];
export type Story = AsyncGenerator<Moment, void, void>;

export const roles = {
  admin: 'TENANT_ADMIN',
  direction: 'EXECUTIVE',
  finances: 'FINANCE_EXECUTIVE',
  parc: 'FLEET_MANAGER',
  atelier: 'WORKSHOP_MANAGER',
  technicien: 'TECHNICIAN',
  conducteur: 'OPERATOR',
} as const;
export type Person = keyof typeof roles;

/** Ce que les chapitres partagent : le client fictif, et les identifiants créés par le premier d'entre eux. */
export interface Stage {
  sector: DemoSector;
  calendar: Calendar;
  usage: Usage;
  post: <T = null>(person: Person, url: string, body?: unknown) => Promise<T>;
  get: <T>(person: Person, url: string) => Promise<T>;
  /** Un passage du moteur d'alertes. Il juge à la date du chargement : à placer dans les derniers jours. */
  watch: OpenTenant['watch'];
  /** Joint un fichier fictif ; `null` si l'antivirus n'est pas prêt : l'histoire se raconte alors sans lui. */
  attach: (person: Person, target: { target: AttachmentTargetKind; targetId: string }, file: DemoFile) => Promise<string | null>;
  /** Les boîtiers GPS du client fictif. */
  gps: OpenTenant['gps'];
  ids: {
    entity: { nodeId: string; legalEntityId: string };
    source: string;
    sites: Map<string, string>;
    assets: Map<string, string>;
    /** Plans d'entretien, par code de classe et nom. */
    services: Map<string, string>;
  };
}

/** Un chapitre rend les histoires d'un domaine. Une mission à venir ajoute le sien dans `chapters/index.ts`. */
export type Chapter = (stage: Stage) => Story[];

export const idOf = (ids: Map<string, string>, code: string): string => {
  const id = ids.get(code);
  if (id === undefined) throw new Error(`Démonstration : ${code} n'existe pas encore`);
  return id;
};

const tenMinutesAfter = (moment: string) => new Date(Date.parse(`${moment}:00Z`) + 600_000).toISOString().slice(0, 16);

export async function play(stories: readonly Story[], calendar: Calendar, at: OpenTenant['at']): Promise<void> {
  const waiting: { story: Story; moment: string }[] = [];
  const queue = (story: Story, step: IteratorResult<Moment, void>, previous = '') => {
    if (step.done) return;
    // Personne ne travaille le jour de repos : le geste a lieu la veille, mais jamais avant celui qui le précède.
    const [day, time] = step.value;
    const wanted = calendar.moment(calendar.isRest(day) ? day + 1 : day, time);
    waiting.push({ story, moment: wanted > previous ? wanted : tenMinutesAfter(previous) });
  };
  for (const story of stories) queue(story, await story.next());
  for (;;) {
    waiting.sort((one, other) => (one.moment < other.moment ? -1 : one.moment > other.moment ? 1 : 0));
    const next = waiting.shift();
    if (!next) return;
    queue(next.story, await at(next.moment, () => next.story.next()), next.moment);
  }
}

/** Dépose un fichier CSV, le met en correspondance, le contrôle, puis le publie sauf si `publish` est faux. */
export async function importFile(
  stage: Stage,
  person: Person,
  file: {
    kind: 'ASSET_REGISTER' | 'METER_READING' | 'EXPENSE' | 'THIRD_PARTY' | 'CONTRACT';
    site: string | null;
    name: string;
    /** Titre de colonne du fichier, puis champ du produit. */
    columns: readonly (readonly [header: string, field: string])[];
    rows: readonly (readonly (string | number | null)[])[];
    publish?: false;
  },
): Promise<void> {
  const { ids, post, get } = stage;
  const lines = [file.columns.map(([header]) => header), ...file.rows.map((row) => row.map((cell) => cell ?? ''))];
  const { batchId } = await post<{ batchId: string }>(person, '/import/batches', {
    sourceId: ids.source,
    kind: file.kind,
    legalEntityId: ids.entity.legalEntityId,
    siteNodeId: file.site === null ? null : idOf(ids.sites, file.site),
    fileName: file.name,
    content: Buffer.from(`${lines.map((line) => line.join(';')).join('\r\n')}\r\n`, 'utf8').toString('base64'),
  });
  await post(person, `/import/batches/${batchId}/mapping`, {
    fields: Object.fromEntries(file.columns.map(([header, field]) => [field, header])),
    dateOrder: 'DMY',
    decimalSeparator: ',',
  });
  const counts = await post<Partial<Record<string, number>>>(person, `/import/batches/${batchId}/check`);
  if (file.publish === false) return;
  const { outcome } = await post<{ outcome: string }>(person, `/import/batches/${batchId}/publish`, {
    acceptedWarnings: counts['WARNING'] ?? 0,
  });
  if (outcome === 'PUBLISHED') return;
  const { items } = await get<{ items: { rowNumber: number; status: string; issues: unknown }[] }>(
    person,
    `/import/batches/${batchId}/records`,
  );
  const refused = items.filter(({ status }) => status !== 'VALID').slice(0, 3);
  throw new Error(`Démonstration : ${file.name} : ${outcome} ${JSON.stringify(refused)}`);
}

/** « JJ/MM/AAAA », comme dans un tableur du client. */
export const frenchDate = (day: string) => day.split('-').reverse().join('/');
