// Ce que le téléphone garde (mission 3.8), dans une vraie base IndexedDB en mémoire : rien d'une personne ne revient après
// sa déconnexion, ce qui a été lu a une fin, et rien ne se mélange entre deux personnes.
import 'fake-indexeddb/auto';
import type { FieldResponse, MeResponse } from '@nexttransit/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const day = 86_400_000;
const answers = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('./api', () => ({ get: vi.fn(), post: answers.post }));

Object.assign(globalThis, { window: new EventTarget() });
Object.assign(navigator, { storage: { persist: () => Promise.resolve(true) } });
const store = await import('./field-store');

const me = (email: string, tenantId: string, membershipId: string, more: object = {}) =>
  ({ email, tenants: [{ tenantId, membershipStatus: 'ACTIVE', tenantStatus: 'ACTIVE', ...more }], active: { tenantId, membershipId } }) as unknown as MeResponse;
const field = () => ({ serverTime: new Date().toISOString(), keepDays: 7, partBytes: 10 }) as unknown as FieldResponse;
const breakdown = { kind: 'DEFECT', path: '/assets/a/defects', body: { description: 'Fuite' }, about: 'T-01' } as const;

let person = 0;
/** Une personne connectée, avec ce qu'elle a lu. */
async function arrive() {
  person += 1;
  const email = `p${String(person)}@essai.invalid`;
  const signedIn = me(email, `client-${String(person)}`, `membre-${String(person)}`);
  const owner = await store.recognise(signedIn);
  if (!owner) throw new Error('Personne non reconnue');
  await store.keepSnapshot(owner, email, field());
  return { email, owner, signedIn };
}

beforeEach(() => {
  vi.useRealTimers();
  answers.post.mockReset();
});

describe('la déconnexion efface tout', () => {
  it('la réponse d’un envoi en cours, arrivée après, ne fait rien revenir', async () => {
    const { email, owner } = await arrive();
    await store.hold(owner, [breakdown], 'DEFECT:a');
    let answer: (value: unknown) => void = () => undefined;
    answers.post.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const sending = store.send(owner, 10);
    await vi.waitFor(() => { expect(answers.post).toHaveBeenCalled(); });
    await store.forgetPerson(email);
    answer({ ok: true, status: 201, data: { defectId: 'd', stop: null } });
    expect(await sending).toBe('DONE');
    expect(await store.entriesOf(owner)).toEqual([]);
  });

  it('ni une lecture, ni une saisie, ni un brouillon ne reviennent d’un autre onglet', async () => {
    const { email, owner } = await arrive();
    await store.forgetPerson(email);
    await store.keepSnapshot(owner, email, field());
    await store.keepDraft({ ...owner, form: 'DEFECT:a', values: { description: 'Secret' }, photos: [], replaces: null });
    // La page dit que la saisie n'est pas gardée ; elle ne la perd pas en silence.
    await expect(store.hold(owner, [breakdown], 'DEFECT:a')).rejects.toThrow();
    expect([await store.snapshotOf(owner), await store.entriesOf(owner), await store.draftsOf(owner)]).toEqual([null, [], []]);
  });

  it('les saisies d’une autre personne restent, comptées et jamais montrées', async () => {
    const first = await arrive();
    await store.hold(first.owner, [breakdown], 'DEFECT:a');
    const second = await arrive();
    expect(await store.entriesOf(second.owner)).toEqual([]);
    expect(await store.waitingForOthers(second.owner)).toBe(1);
    await store.forgetPerson(second.email);
    expect(await store.entriesOf(first.owner)).toHaveLength(1);
    expect(await store.unsentOf(first.email)).toBe(1);
    await store.forgetPerson(first.email);
  });
});

describe('ce qui a été lu a une fin, les saisies non envoyées restent', () => {
  it('après la durée d’une session, sans réseau', async () => {
    const { owner } = await arrive();
    await store.hold(owner, [breakdown], 'DEFECT:a');
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 6 * day });
    expect(await store.snapshotOf(owner)).not.toBeNull();
    vi.setSystemTime(Date.now() + 2 * day);
    expect(await store.snapshotOf(owner)).toBeNull();
    vi.useRealTimers();
    // Effacé pour de bon : remettre l'horloge en arrière ne le rend pas.
    expect(await store.snapshotOf(owner)).toBeNull();
    expect(await store.entriesOf(owner)).toHaveLength(1);
  });

  it('quand la session a été fermée ailleurs, ou l’accès suspendu', async () => {
    const closed = await arrive();
    await store.hold(closed.owner, [breakdown], 'DEFECT:a');
    await store.forgetWhatWasRead();
    expect([await store.snapshotOf(closed.owner), (await store.entriesOf(closed.owner)).length]).toEqual([null, 1]);
    const { email, owner } = await arrive();
    await store.hold(owner, [breakdown], 'DEFECT:a');
    await store.recognise(me(email, owner.tenantId, owner.author, { membershipStatus: 'SUSPENDED' }));
    expect([await store.snapshotOf(owner), (await store.entriesOf(owner)).length]).toEqual([null, 1]);
  });

  it('un accès retiré efface tout chez ce client', async () => {
    const { email, owner } = await arrive();
    await store.hold(owner, [{ ...breakdown, photo: { name: 'a.jpg', bytes: new ArrayBuffer(4) } }], 'DEFECT:a');
    await store.recognise({ email, tenants: [], active: null } as unknown as MeResponse);
    expect([await store.snapshotOf(owner), await store.entriesOf(owner), await store.currentOwner()]).toEqual([null, [], null]);
  });
});

describe('garder une saisie', () => {
  it('le brouillon et ses photos partent avec elle ; corrigée, elle garde son heure, son rang et son écart d’horloge', async () => {
    const { owner } = await arrive();
    const draft = { ...owner, form: 'DEFECT:a', values: { description: 'Fuite' }, photos: [], replaces: null };
    await store.keepDraft(draft);
    await store.keepDraft({ ...draft, form: store.photosOf('DEFECT:a'), photos: [{ name: 'a.jpg', bytes: new ArrayBuffer(4) }] });
    expect(await store.draftsOf(owner)).toEqual(['DEFECT:a']);
    await store.hold(owner, [breakdown], 'DEFECT:a');
    expect(await store.draftsOf(owner)).toEqual([]);
    const [first] = await store.entriesOf(owner);
    if (!first) throw new Error('Saisie absente');
    expect(Math.abs(first.clockGap ?? Infinity)).toBeLessThan(5000);
    await store.hold(owner, [breakdown], 'DEFECT:b');
    await store.hold(owner, [{ ...breakdown, id: first.id, body: { description: 'Fuite d’huile' } }], 'DEFECT:a');
    const [corrected, ...others] = await store.entriesOf(owner);
    expect(corrected).toMatchObject({ ...first, body: { description: 'Fuite d’huile' } });
    expect(others).toHaveLength(1);
  });
});
