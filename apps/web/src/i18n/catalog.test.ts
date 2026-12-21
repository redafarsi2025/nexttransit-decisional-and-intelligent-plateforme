import { describe, expect, it } from 'vitest';
import { completeWithFrench } from './catalog';

describe('repli sur le français', () => {
  const french = { Auth: { title: 'Connexion', errors: { network: 'Réseau indisponible' } }, Home: { title: 'Accueil' } };

  it('garde une traduction complète telle quelle, sans incident', () => {
    const missing: string[] = [];
    const english = { Auth: { title: 'Sign in', errors: { network: 'Network down' } }, Home: { title: 'Home' } };
    expect(completeWithFrench(english, french, (key) => missing.push(key))).toEqual(english);
    expect(missing).toEqual([]);
  });

  it('affiche le français pour une clé absente, vide, ou un groupe absent, et journalise chaque clé', () => {
    const missing: string[] = [];
    const arabic = { Auth: { title: ' ', errors: {} }, Extra: { x: 'y' } };
    expect(completeWithFrench(arabic, french, (key) => missing.push(key))).toEqual(french);
    expect(missing).toEqual(['Auth.title', 'Auth.errors.network', 'Home']);
  });

  it('remplace une valeur d’une autre forme que le français', () => {
    const missing: string[] = [];
    const broken = { Auth: 'texte', Home: { title: { nested: 'x' } } };
    expect(completeWithFrench(broken, french, (key) => missing.push(key))).toEqual(french);
    expect(missing).toEqual(['Auth', 'Home.title']);
    missing.length = 0;
    expect(completeWithFrench({ Auth: null, Home: { title: null } }, french, (key) => missing.push(key))).toEqual(french);
    expect(missing).toEqual(['Auth', 'Home.title']);
  });
});
