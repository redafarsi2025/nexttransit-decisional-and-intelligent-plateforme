import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { readSettings, settings, type PlatformSettings } from './index.js';

const folder = mkdtempSync(join(tmpdir(), 'reglages-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const shipped = readFileSync(join(import.meta.dirname, '../platform.json'), 'utf8');
/** Le fichier livré, changé sur un point. */
function fileWith(change: (content: PlatformSettings) => void): string {
  const content = JSON.parse(shipped) as PlatformSettings;
  change(content);
  const file = join(folder, `${crypto.randomUUID()}.json`);
  writeFileSync(file, JSON.stringify(content));
  return file;
}

describe('réglages de la plateforme', () => {
  it('le fichier livré est complet et rendu tel quel', () => {
    expect(settings).toEqual(JSON.parse(shipped));
  });

  it('une valeur absente arrête la lecture et se nomme : rien ne la remplace', () => {
    const file = fileWith(({ accounts }) => {
      Reflect.deleteProperty(accounts, 'invitationDays');
    });
    expect(() => readSettings(file)).toThrow('accounts.invitationDays');
  });

  it.each<[string, (content: PlatformSettings) => void, string]>([
    ['zéro', (one) => { one.api.pageSize = 0; }, 'api.pageSize'],
    ['un nombre négatif', (one) => { one.mail.attempts = -1; }, 'mail.attempts'],
    ['une fraction', (one) => { one.events.relayEverySeconds = 0.5; }, 'events.relayEverySeconds'],
    ['un texte', (one) => { Object.assign(one.alerts, { watchEveryMinutes: '5' }); }, 'alerts.watchEveryMinutes'],
    ['un réglage inconnu', (one) => { Object.assign(one.api, { pageSise: 3 }); }, 'pageSise'],
    ['une limite par personne sur une route publique', (one) => { Object.assign(one.accounts.quotas.login, { subject: 5 }); }, 'accounts.quotas.login'],
    ['un pays mal écrit', (one) => { one.proposals.restDaysByCountry['Algérie'] = [5]; }, 'proposals.restDaysByCountry'],
    ['un huitième jour', (one) => { one.proposals.restDaysByCountry['DZ'] = [8]; }, 'proposals.restDaysByCountry.DZ'],
    ['une inactivité plus longue que la session', (one) => { one.accounts.sessionIdleHours = one.accounts.sessionLifetimeDays * 24 + 1; }, 'accounts.sessionIdleHours'],
  ])('refuse %s', (_case, change, where) => {
    expect(() => readSettings(fileWith(change))).toThrow(where);
  });

  it('un fichier absent ou illisible se dit', () => {
    expect(() => readSettings(join(folder, 'absent.json'))).toThrow('illisibles');
  });

  it('PLATFORM_SETTINGS_FILE désigne un autre fichier', async () => {
    vi.stubEnv('PLATFORM_SETTINGS_FILE', fileWith((one) => { one.api.pageSize = 37; }));
    vi.resetModules();
    const other = await import('./index.js');
    expect(other.settings.api.pageSize).toBe(37);
  });
});
