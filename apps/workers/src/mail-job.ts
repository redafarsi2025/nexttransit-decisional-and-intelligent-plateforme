// Un e-mail demandé par l'API. Le jeton est créé ici, au dernier moment : il n'est ni dans la file, ni dans un journal.
import { emailAddress, mailJobSchema } from '@nexttransit/contracts';
import type { Database } from '@nexttransit/database';
import { issueAccountToken, issueInvitationToken } from '@nexttransit/identity';
import { UnrecoverableError } from 'bullmq';
import type { MailMessage, MailSender } from './mail-sender.js';
import { renderMessage } from './messages.js';
import { runTenantJob } from './tenant-job.js';

export interface MailServices {
  /** Connexion de nt_worker. */
  jobs: Database;
  /** Connexion de nt_auth, pour créer les jetons de compte seulement. */
  auth: Database;
  /** `null` : aucun envoi n'est réglé. */
  sender: MailSender | null;
  webOrigin: string;
}

export async function runMailJob(services: MailServices, data: unknown): Promise<void> {
  const { sender } = services;
  if (!sender) throw new UnrecoverableError("Aucun envoi d'e-mails n'est réglé (SMTP_URL, MAIL_FROM)");
  const message = await prepare(services, data);
  if (!message) return;
  const failure = await sender.send({ ...message, to: emailAddress.parse(message.to) }).then(() => null, codeOf);
  if (failure !== null) throw new Error(`Envoi impossible : ${failure}`);
}

/** Le message d'origine cite l'adresse : seul le code sort, sans l'erreur elle-même. */
function codeOf(error: unknown): string {
  const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
  return [code, responseCode].filter((part) => typeof part === 'string' || typeof part === 'number').join(' ');
}

/** `null` : rien à envoyer, par exemple une récupération pour une adresse sans compte. */
async function prepare({ jobs, auth, webOrigin }: MailServices, data: unknown): Promise<MailMessage | null> {
  const parsed = mailJobSchema.safeParse(data);
  if (!parsed.success) throw new UnrecoverableError('Tâche illisible');
  const job = parsed.data;
  // Après « # », le jeton reste dans le navigateur : il n'est écrit ni par un serveur, ni par un site voisin.
  const linkTo = (locale: string, page: string, token?: string) =>
    `${webOrigin}/${locale}/${page}${token ? `#${token}` : ''}`;

  if (job.kind === 'invitation') {
    const invitation = await runTenantJob(jobs, job, (transaction) =>
      issueInvitationToken(transaction, job.invitationId),
    );
    if (!invitation) return null;
    const { email, locale, tenantName, token } = invitation;
    const link = linkTo(locale, 'invitation', token);
    return { to: email, ...renderMessage('invitation', locale, { link, tenant: tenantName }) };
  }

  const { kind, email, locale } = job;
  const render = (message: Parameters<typeof renderMessage>[0], link: string) => ({
    to: email,
    ...renderMessage(message, locale, { link }),
  });
  // Un changement sur le compte : si ce n'est pas la personne, elle reprend la main par un nouveau mot de passe.
  if (kind === 'password_changed' || kind === 'second_factor_enabled' || kind === 'second_factor_removed') {
    return render(kind, linkTo(locale, 'recovery'));
  }
  const token = await issueAccountToken(auth, kind === 'signup' ? 'SIGNUP' : 'RECOVERY', email);
  if (token) return render(kind, linkTo(locale, kind, token));
  return kind === 'signup' ? render('known_account', linkTo(locale, 'login')) : null;
}
