// Les e-mails, jusqu'à une vraie boîte SMTP locale (Mailpit). Aucun message ne sort du poste.
import { once } from 'node:events';
import { createServer, type AddressInfo } from 'node:net';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMailJob } from '../../apps/workers/dist/mail-job.js';
import { smtpSender } from '../../apps/workers/dist/mail-sender.js';
import { renderMessage } from '../../apps/workers/dist/messages.js';
import { imageOf } from '../../tools/database.ts';
import { eventually, newEmail, newSecret, startProduct, tokenIn, webOrigin, type Product } from './product.ts';

const from = 'expediteur@essai.invalid';
let mailpit: StartedTestContainer;
let product: Product;

beforeAll(async () => {
  mailpit = await new GenericContainer(imageOf('axllent/mailpit'))
    .withExposedPorts(1025, 8025)
    .withWaitStrategy(Wait.forHttp('/readyz', 8025))
    .start();
  const address = `smtp://127.0.0.1:${String(mailpit.getMappedPort(1025))}`;
  product = await startProduct(smtpSender({ SMTP_URL: address, MAIL_FROM: from }) ?? undefined);
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
  await (mailpit as StartedTestContainer | undefined)?.stop();
});

interface Received {
  ID: string;
  Subject: string;
  Text: string;
  From: { Address: string };
  To: { Address: string }[];
  Cc: unknown[] | null;
  Bcc: unknown[] | null;
}
async function read<T>(path: string): Promise<T> {
  const response = await fetch(`http://127.0.0.1:${String(mailpit.getMappedPort(8025))}/${path}`);
  return (path.endsWith('/raw') ? response.text() : response.json()) as Promise<T>;
}
/** Le seul message reçu par cette adresse. */
const received = (email: string) =>
  eventually('un e-mail dans Mailpit', async () => {
    const query = encodeURIComponent(`to:"${email}"`);
    const { messages } = await read<{ messages: { ID: string }[] }>(`api/v1/search?query=${query}`);
    expect(messages.length).toBeLessThan(2);
    return messages[0] && read<Received>(`api/v1/message/${messages[0].ID}`);
  });

describe('avec Mailpit', () => {
  it.each([
    ['fr', 'Créez votre compte NextTransit', '24 heures'],
    ['ar', 'أنشئ حسابك في NextTransit', '24 ساعة'],
    ['en', 'Create your NextTransit account', '24 hours'],
  ])('en %s, le lien reçu termine l’inscription', async (locale, subject, duration) => {
    const [email, password] = [newEmail(), newSecret()];
    expect((await product.send('POST', '/signup/request', { body: { email, locale } })).status).toBe(202);
    const mail = await received(email);
    expect(mail).toMatchObject({ Subject: subject, From: { Address: from }, To: [{ Address: email }] });
    expect(mail.Text).toContain(duration);
    expect(mail.Text).toContain(`${webOrigin}/${locale}/signup#`);
    const body = {
      token: tokenIn(mail.Text),
      account: { displayName: 'Personne fictive', password },
      organization: product.organization,
    };
    expect((await product.send('POST', '/signup/complete', { body })).status).toBe(201);
    await product.logIn(email, password);
  });

  it('un retour à la ligne dans le nom de l’entreprise n’ajoute ni en-tête, ni destinataire, ni ligne', async () => {
    const [email, password, guest] = [newEmail(), newSecret(), newEmail()];
    await product.send('POST', '/signup/request', { body: { email } });
    const body = {
      token: tokenIn((await received(email)).Text),
      account: { displayName: 'Personne fictive', password },
      organization: product.organization,
    };
    await product.send('POST', '/signup/complete', { body });
    // Sans second facteur, l'administrateur n'invite personne ; l'activation change le cookie.
    const { cookie } = await product.enableSecondFactor(await product.logIn(email, password), password);
    // L'API refuse un tel nom : il est écrit en base, comme si ce contrôle avait manqué.
    const admin = await product.database.connect();
    const name = `Piège\r\nBcc: autre@essai.invalid\r\n\r\nFaux texte\u2028fin`;
    const { rowCount } = await admin.query(
      `UPDATE iam.tenant t SET name = $2 FROM iam.tenant_membership m JOIN iam.user_identity u ON u.id = m.user_id
       WHERE m.tenant_id = t.tenant_id AND u.email = $1`,
      [email, name],
    );
    expect(rowCount).toBe(1);
    await product.send('POST', '/invitations', { cookie, body: { email: guest, role: 'AUDITOR', nodeId: null } });
    const mail = await received(guest);
    expect(mail.To).toEqual([{ Name: '', Address: guest }]);
    expect([mail.Cc ?? [], mail.Bcc ?? []]).toEqual([[], []]);
    expect(mail.Text).toContain('Piège Bcc: autre@essai.invalid Faux texte fin');
    const raw = await read<string>(`api/v1/message/${mail.ID}/raw`);
    expect(raw.slice(0, raw.indexOf('\r\n\r\n'))).not.toMatch(/Bcc|autre|Pi/);
  });
});

describe('envoi', () => {
  it('une tâche avec plusieurs adresses ou du texte libre n’est pas envoyée', async () => {
    const sent: unknown[] = [];
    const sender = { send: (message: unknown) => Promise.resolve(void sent.push(message)) };
    const [one, two] = [newEmail(), newEmail()];
    for (const email of [`${one}, ${two}`, `Nom <${one}>`, `${one}\r\nBcc: ${two}`]) {
      const job = { kind: 'password_changed', email, locale: 'fr' };
      await expect(runMailJob({ ...product.services, sender }, job)).rejects.toThrow('Tâche illisible');
    }
    expect(sent).toEqual([]);
  });

  it.each([
    [{ SMTP_URL: 'smtp://127.0.0.1:1025' }, 'vont ensemble'],
    [{ MAIL_FROM: from }, 'vont ensemble'],
    [{ SMTP_URL: 'smtp://127.0.0.1:1025', MAIL_FROM: 'Nom <x@essai.invalid>' }, "n'est pas une adresse"],
    [{ SMTP_URL: 'http://127.0.0.1:1025', MAIL_FROM: from }, 'SMTP_URL doit'],
    [{ SMTP_URL: 'smtp://127.0.0.1', MAIL_FROM: from }, 'SMTP_URL doit'],
    [{ SMTP_URL: 'smtp://essai.invalid:25?ignoreTLS=true', MAIL_FROM: from }, 'SMTP_URL doit'],
  ])('un réglage incomplet ou douteux arrête le démarrage : %o', (env, message) => {
    expect(() => smtpSender(env)).toThrow(message);
  });

  it('sans réglage, il n’y a pas d’envoi, et pas de valeur par défaut', () => {
    expect(smtpSender({})).toBeNull();
  });

  it('hors du poste, un serveur sans TLS ne reçoit ni identifiant ni message', async () => {
    const heard: string[] = [];
    const server = createServer((socket) => {
      socket.on('error', () => undefined);
      socket.write('220 essai\r\n');
      socket.on('data', (chunk) => {
        for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
          heard.push(line.split(' ')[0] ?? '');
          socket.write(line.startsWith('EHLO') ? '250-essai\r\n250 AUTH PLAIN\r\n' : '250 oui\r\n');
        }
      });
    });
    // 127.0.0.2 est bien ce poste, mais n'est pas dans la liste des adresses dispensées de TLS.
    await once(server.listen(0, '127.0.0.2'), 'listening');
    const { port } = server.address() as AddressInfo;
    const url = new URL(`smtp://127.0.0.2:${String(port)}`);
    url.username = 'essai';
    url.password = newSecret();
    const sender = smtpSender({ SMTP_URL: url.href, MAIL_FROM: from });
    const message = { to: newEmail(), subject: 'Essai', text: 'Essai' };
    await expect(sender?.send(message)).rejects.toThrow();
    server.close();
    expect(heard).toContain('STARTTLS');
    expect(heard).not.toContain('AUTH');
    expect(heard).not.toContain('MAIL');
  });

  it('un message dont une valeur manque n’est pas envoyé à moitié', () => {
    expect(() => renderMessage('invitation', 'fr', { link: webOrigin })).toThrow('valeur tenant absente');
  });
});
