// Refus du module, par un code stable traduit à l'écran (section `Field.refusal` des messages).
import { RuleViolation, type MembershipId } from '@nexttransit/domain';

export const syncRefusals = [
  'sync.entry_changed',
  'sync.other_author',
  'sync.upload_gap',
  'sync.upload_missing',
  'sync.upload_part_small',
  'sync.upload_too_large',
  'sync.uploads_full',
] as const;
export type SyncRefusal = (typeof syncRefusals)[number];

export function refuse(code: SyncRefusal): never {
  throw new RuleViolation(code);
}

export interface Caller {
  membershipId: MembershipId;
}
