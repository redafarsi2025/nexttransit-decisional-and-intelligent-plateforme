import type { ErrorCode } from '@nexttransit/contracts';

/** Refus volontaire d'une requête : un statut et un code stable, jamais une donnée. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    readonly fields?: string[],
  ) {
    super(code);
    this.name = 'Refusal';
  }
}
