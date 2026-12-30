// Toute requête passe ici. Une route est fermée sauf si elle porte @Public().
import { timingSafeEqual } from 'node:crypto';
import { sessionRevokedHeader } from '@nexttransit/contracts';
import { createParamDecorator, SetMetadata, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { durations, readSession, wasRevoked, type Session } from '@nexttransit/identity';
import type { Backend } from './backend.js';
import { Refusal } from './refusal.js';

/** Ce que l'API lit d'une requête Fastify. */
export interface HttpRequest {
  method: string;
  headers: Record<string, string | string[] | undefined>;
  session?: Session;
}
export interface HttpReply {
  header: (name: string, value: string) => unknown;
  status: (code: number) => unknown;
}

const isPublic = 'nexttransit:public';
const isMachine = 'nexttransit:machine';
export const Public = () => SetMetadata(isPublic, true);
/** Exempte le contrôle d'origine navigateur ; la garde vérifie le secret machine avant toute validation du corps. */
export const Machine = () => SetMetadata(isMachine, true);
/** La session vérifiée par la garde. */
export const CurrentSession = createParamDecorator((_data: unknown, context: ExecutionContext): Session => {
  const { session } = context.switchToHttp().getRequest<HttpRequest>();
  if (!session) throw new Refusal(401, 'unauthenticated');
  return session;
});

// « __Host- » : le navigateur exige Secure et Path=/, et refuse qu'un sous-domaine pose ce cookie.
const cookieName = '__Host-nexttransit';
const attributes = 'Path=/; HttpOnly; Secure; SameSite=Lax';

export const setSessionCookie = (reply: HttpReply, token: string) =>
  reply.header(
    'set-cookie',
    `${cookieName}=${token}; ${attributes}; Max-Age=${String(durations.sessionLifetime)}`,
  );
export const clearSessionCookie = (reply: HttpReply) =>
  reply.header('set-cookie', `${cookieName}=; ${attributes}; Max-Age=0`);

/** Le jeton du cookie de session, sans rien vérifier. */
export function tokenOf(request: HttpRequest): string | null {
  return (
    new RegExp(`(?:^|;\\s*)${cookieName}=([\\w-]{43})(?:;|$)`).exec(String(request.headers['cookie'] ?? ''))?.[1] ??
    null
  );
}

/** Une session qui attend son second facteur n'est pas une session : `null`. */
export async function sessionOf(backend: Backend, request: HttpRequest): Promise<Session | null> {
  const token = tokenOf(request);
  return token ? readSession(backend.auth, token) : null;
}

export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly backend: Backend,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest>();
    const reply = context.switchToHttp().getResponse<HttpReply>();

    const handlers = [context.getHandler(), context.getClass()];
    const machine = this.reflector.getAllAndOverride<boolean | undefined>(isMachine, handlers) === true;

    // Une requête de navigateur est protégée par origine + JSON. Une route machine dédiée garde JSON et son propre secret.
    if (!['GET', 'HEAD'].includes(request.method)) {
      if (!machine && request.headers['origin'] !== this.backend.webOrigin) throw new Refusal(403, 'origin_refused');
      const type = String(request.headers['content-type'] ?? '').split(';')[0];
      if (type?.trim().toLowerCase() !== 'application/json') throw new Refusal(415, 'json_required');
    }

    if (machine) {
      const expected = this.backend.traccarForwardToken;
      if (!expected) throw new Refusal(503, 'unavailable');
      const supplied = Buffer.from(String(request.headers['x-nexttransit-traccar-token'] ?? ''), 'utf8');
      const secret = Buffer.from(expected, 'utf8');
      if (supplied.length !== secret.length || !timingSafeEqual(supplied, secret)) {
        throw new Refusal(401, 'unauthenticated');
      }
    }

    if (this.reflector.getAllAndOverride<boolean | undefined>(isPublic, handlers)) return true;
    const token = tokenOf(request);
    const session = token ? await readSession(this.backend.auth, token) : null;
    if (!session) {
      // Un téléphone garde ce qu'il a lu quand sa session expire ; il l'efface quand elle a été fermée exprès.
      if (token && (await wasRevoked(this.backend.auth, token))) reply.header(sessionRevokedHeader, '1');
      throw new Refusal(401, 'unauthenticated');
    }
    request.session = session;
    return true;
  }
}
