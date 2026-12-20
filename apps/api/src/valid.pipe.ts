import type { PipeTransform } from '@nestjs/common';
import type { z } from 'zod';
import { Refusal } from './refusal.js';

/** Vérifie une entrée par son contrat. Le refus nomme les champs, jamais leur valeur. */
export class Valid<T> implements PipeTransform<unknown, T> {
  constructor(private readonly schema: z.ZodType<T>) {}

  transform(value: unknown): T {
    const result = this.schema.safeParse(value);
    if (result.success) return result.data;
    throw new Refusal(400, 'invalid_request', [
      ...new Set(result.error.issues.map(({ path }) => path.join('.')).filter((field) => field !== '')),
    ]);
  }
}
