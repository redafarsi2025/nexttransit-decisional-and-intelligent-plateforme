// Des signatures arrivées pendant le démarrage de l'antivirus servent dès qu'il est déclaré prêt.
import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { startingAntivirus } from './files.ts';

it('relit une fois ses signatures avant d’être déclaré prêt', { timeout: 180_000 }, async () => {
  const { container, ready } = await startingAntivirus();
  try {
    const content = 'fichier reconnu par une signature tardive';
    const signature = `${createHash('md5').update(content).digest('hex')}:${String(content.length)}:Essai.Tardif`;
    // Deux secondes : il a déjà dressé la liste des signatures qu'il charge.
    const late = await container.exec(['sh', '-c', `sleep 2; printf '${content}' > /tmp/essai; echo '${signature}' > /var/lib/clamav/tardif.hdb`]);
    expect(late.exitCode).toBe(0);
    await expect.poll(async () => (await container.exec(['sh', '-c', ready])).exitCode, { timeout: 120_000, interval: 1000 }).toBe(0);

    expect((await container.exec(['clamdscan', '--stream', '--no-summary', '/tmp/essai'])).output).toContain('Essai.Tardif');
    // Prêt, il ne les relit plus à chaque vérification.
    expect((await container.exec(['sh', '-c', ready])).exitCode).toBe(0);
    // Une lecture au démarrage, une avant d'être prêt.
    const { output } = await container.exec(['grep', '-c', 'Reading databases', '/var/log/clamav/clamd.log']);
    expect(output.trim()).toBe('2');
  } finally {
    await container.stop();
  }
});
