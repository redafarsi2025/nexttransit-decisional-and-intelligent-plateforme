// Ce que l'application fournit au module : qui agit, et ce que cette personne peut faire des fichiers d'un enregistrement.
import type { AttachmentRights, AttachmentTarget } from '@nexttransit/contracts';
import { RuleViolation, type MembershipId } from '@nexttransit/domain';

export interface Reader {
  /** L'appartenance de la personne qui lit ; `null` pour un accès support. */
  self: MembershipId | null;
  /**
   * Répondu par le module à qui l'enregistrement appartient. Un enregistrement inexistant chez ce client répond comme un
   * enregistrement interdit : par un refus d'accès.
   */
  rightsOn: (target: AttachmentTarget) => Promise<AttachmentRights>;
}
export interface Caller extends Reader {
  self: MembershipId;
}

/** Refus du module, par un code stable traduit à l'écran (section `Attachments.refusal` des messages). */
export const evidenceRefusals = [
  'evidence.file_empty',
  'evidence.file_too_large',
  'evidence.file_type',
  'evidence.file_unreadable',
  'evidence.file_protected',
  'evidence.file_infected',
  'evidence.file_exists',
  'evidence.file_withdrawn',
  'evidence.file_kept',
  'evidence.photo_expected',
  'evidence.nature_refused',
  'evidence.record_closed',
  'evidence.too_many',
] as const;
export type EvidenceRefusal = (typeof evidenceRefusals)[number];

export function refuse(code: EvidenceRefusal): never {
  throw new RuleViolation(code);
}

/** Les règles sont tenues par la base ; ses refus deviennent les codes du module. */
const refusals: Record<string, EvidenceRefusal> = {
  attachment_target_closed: 'evidence.record_closed',
  attachment_count: 'evidence.too_many',
  attachment_same_file_key: 'evidence.file_exists',
  attachment_withdrawn: 'evidence.file_withdrawn',
  attachment_kept: 'evidence.file_kept',
  attachment_photo: 'evidence.photo_expected',
  attachment_nature: 'evidence.nature_refused',
};

/** Une autre erreur passe telle quelle. Après un refus, la transaction entière est annulée. */
export async function translated<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { constraint } = error as { constraint?: unknown };
    const code = typeof constraint === 'string' ? refusals[constraint] : undefined;
    if (code) refuse(code);
    throw error;
  }
}

/** L'antivirus ou le stockage ne répond pas, ou ne peut pas garantir son contrôle : rien n'est gardé. */
export class FilesUnavailable extends Error {
  constructor(what: string, options?: ErrorOptions) {
    super(what, options);
    this.name = 'FilesUnavailable';
  }
}
