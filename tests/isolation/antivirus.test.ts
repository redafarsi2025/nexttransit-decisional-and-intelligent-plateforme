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
    // Prêt, il ne les relit plus à chaque vérification, même si tout s'est joué dans la même seconde.
    const again = await container.exec(['sh', '-c', `touch -r /tmp/clamd.sock /tmp/reloaded; ${ready} && ! [ /tmp/reloaded -nt /tmp/clamd.sock ]`]);
    expect(again.exitCode, again.output).toBe(0);
    // Après un redémarrage, il les relit : la marque est plus ancienne que lui.
    const restarted = await container.exec(['sh', '-c', `touch -d '2026-01-01 00:00' /tmp/reloaded; ${ready} && ! [ /tmp/clamd.sock -nt /tmp/reloaded ]`]);
    expect(restarted.exitCode, restarted.output).toBe(0);
  } finally {
    await container.stop();
  }
});
