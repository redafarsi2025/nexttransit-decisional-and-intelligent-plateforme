// Les chapitres du jeu de démonstration. Une mission qui ajoute un écran ajoute ici son chapitre, et rien d'autre.
import type { Chapter } from '../story.ts';
import { alerts } from './alerts.ts';
import { attachments } from './attachments.ts';
import { caeRules } from './cae-rules.ts';
import { contracts } from './contracts.ts';
import { contradictions } from './contradictions.ts';
import { custody } from './custody.ts';
import { decisions } from './decisions.ts';
import { documents } from './documents.ts';
import { downtime } from './downtime.ts';
import { expenses } from './expenses.ts';
import { field } from './field.ts';
import { followUp } from './follow-up.ts';
import { fuel } from './fuel.ts';
import { indicators } from './indicators.ts';
import { inspections } from './inspections.ts';
import { limits } from './limits.ts';
import { map } from './map.ts';
import { park } from './park.ts';
import { positions } from './positions.ts';
import { services } from './services.ts';
import { workshop } from './workshop.ts';

/** `park` d'abord : il crée les lieux et les équipements que les autres nomment. */
export const chapters: readonly Chapter[] = [park, contracts, expenses, downtime, workshop, decisions, followUp, indicators, alerts, contradictions, limits, caeRules, services, inspections, fuel, documents, custody, map, positions, attachments, field];
