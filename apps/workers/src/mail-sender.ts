// L'envoi d'un e-mail, derrière une petite interface : SMTP en service, une boîte en mémoire dans les essais.
import { emailAddress } from '@nexttransit/contracts';
import { productName } from '@nexttransit/domain';
import { createTransport } from 'nodemailer';

export interface MailMessage {
  /** Une seule adresse, vérifiée par son contrat. */
  to: string;
  subject: string;
  text: string;
}
export interface MailSender {
  send: (message: MailMessage) => Promise<void>;
}

/** Le poste lui-même : le seul cas où un envoi sans TLS est permis. */
const localHosts = ['127.0.0.1', '[::1]', 'localhost'];

/**
 * Réglé par SMTP_URL et MAIL_FROM. `null` si aucun des deux n'est posé : chaque envoi échouera, en le disant.
 * « smtps: » ouvre la connexion en TLS ; « smtp: » exige STARTTLS, sauf vers le poste lui-même.
 */
export function smtpSender(env: NodeJS.ProcessEnv): MailSender | null {
  const { SMTP_URL: address, MAIL_FROM: from } = env;
  if (!address && !from) return null;
  if (!address || !from) throw new Error('SMTP_URL et MAIL_FROM vont ensemble');
  if (!emailAddress.safeParse(from).success) throw new Error("MAIL_FROM n'est pas une adresse");
  const url = URL.parse(address);
  if (!url || !['smtp:', 'smtps:'].includes(url.protocol) || !url.hostname || !url.port || url.search) {
    throw new Error('SMTP_URL doit avoir la forme smtps://hôte:port, sans autre réglage');
  }
  const secure = url.protocol === 'smtps:';
  const transport = createTransport({
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port),
    secure,
    requireTLS: !secure && !localHosts.includes(url.hostname),
    tls: { minVersion: 'TLSv1.2' },
    ...(url.username && {
      auth: { user: decodeURIComponent(url.username), pass: decodeURIComponent(url.password) },
    }),
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return {
    send: async ({ to, subject, text }) => {
      // Des objets, jamais du texte : nodemailer n'analyse alors aucune liste d'adresses.
      await transport.sendMail({
        from: { name: productName, address: from },
        to: { name: '', address: to },
        subject,
        text,
      });
    },
  };
}
