// Toute erreur devient un code stable, sans donnée. Le journal ne cite ni la requête ni le message d'origine.
import type { ErrorCode } from '@nexttransit/contracts';
import { AccessDenied, RuleViolation } from '@nexttransit/domain';
import { FilesUnavailable } from '@nexttransit/evidence';
import { Catch, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import { Refusal } from './refusal.js';

interface Answer {
  status: number;
  body: { error: ErrorCode; fields?: string[]; rule?: string };
}

/** Statut porté par une erreur de Nest ou de Fastify : route inconnue, corps illisible ou trop long. */
function statusOf(error: unknown): number {
  const { status, statusCode } = error as { status?: unknown; statusCode?: unknown };
  return [status, statusCode].find((value) => typeof value === 'number') ?? 500;
}

function answerTo(error: unknown): Answer {
  if (error instanceof Refusal) {
    return { status: error.status, body: { error: error.code, ...(error.fields && { fields: error.fields }) } };
  }
  if (error instanceof AccessDenied) return { status: 403, body: { error: 'access_denied' } };
  if (error instanceof RuleViolation) return { status: 422, body: { error: 'rule_violated', rule: error.rule } };
  if (error instanceof FilesUnavailable) return { status: 503, body: { error: 'files_unavailable' } };
  const status = statusOf(error);
  if (status === 404) return { status, body: { error: 'not_found' } };
  if (status === 415) return { status, body: { error: 'json_required' } };
  if (status >= 400 && status < 500) return { status, body: { error: 'invalid_request' } };
  return { status: 500, body: { error: 'internal' } };
}

@Catch()
export class ErrorsFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const { status, body } = answerTo(error);
    if (status === 500) {
      const { name, code, stack } = error as { name?: string; code?: string; stack?: string };
      // Le message peut citer une valeur : seuls le nom, le code et les lignes de la pile sont écrits.
      const lines = (stack ?? '').split('\n').filter((line) => /^\s+at /.test(line));
      console.error([`Erreur interne : ${name ?? 'inconnue'} ${code ?? ''}`, ...lines].join('\n'));
    }
    if (error instanceof FilesUnavailable) {
      // Une phrase écrite par le module, et le nom de la panne : ni fichier, ni adresse, ni clé.
      console.error(`Pièces jointes : ${error.message} (${error.cause instanceof Error ? error.cause.name : 'sans cause'})`);
    }
    const reply = host.switchToHttp().getResponse<{ status: (code: number) => { send: (body: unknown) => unknown } }>();
    reply.status(status).send(body);
  }
}
