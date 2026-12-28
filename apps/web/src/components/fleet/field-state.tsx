'use client';
// L'état de la saisie sans réseau, pour les écrans : ce que le téléphone garde, ce qui attend, et quand envoyer. La page
// s'ouvre d'abord sur ce qui est gardé ; le réseau, s'il répond, le met à jour et fait partir les saisies.
import { fieldWait, type FieldResponse, type MeResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, usePathname, useRouter } from '../../i18n/navigation';
import { get } from '../../lib/api';
import {
  canHold,
  currentOwner,
  draftOf,
  dropDraft,
  dropReceived,
  entriesOf,
  forgetWhatWasRead,
  keepDraft,
  keepSnapshot,
  onFieldChange,
  photosOf,
  recognise,
  send,
  snapshotOf,
  waitingForOthers,
  type Photo,
  type Snapshot,
} from '../../lib/field-store';
import { blockedBy, type HeldEntry, type Owner } from '../../lib/outbox';

/** Ce qu'on sait du serveur. `UNKNOWN` : pas encore de réponse. */
export type Connection = 'UNKNOWN' | 'ONLINE' | 'OFFLINE' | 'SIGNED_OUT' | 'REFUSED';
export interface Held {
  owner: Owner | null;
  snapshot: Snapshot | null;
  entries: HeldEntry[];
  /** Saisies d'autres personnes, en attente sur ce téléphone. */
  others: number;
}

async function readHeld(): Promise<Held> {
  const owner = await currentOwner();
  const [snapshot, entries, others] = await Promise.all([owner && snapshotOf(owner), owner ? entriesOf(owner) : [], waitingForOthers(owner)]);
  return { owner, snapshot, entries, others };
}
/** Peut partir dès maintenant : une saisie qui en attend une refusée ne le peut pas. */
export const canLeave = (entries: HeldEntry[]) => entries.some((one) => one.state === 'WAITING' && blockedBy(one, entries) === null);

/** Rappelle `work` au retour du réseau, au retour sur la page, et de temps en temps tant que `waiting` est vrai. */
function useRetry(work: () => void, waiting: boolean) {
  useEffect(() => {
    const seen = () => { if (document.visibilityState === 'visible') work(); };
    window.addEventListener('online', work);
    document.addEventListener('visibilitychange', seen);
    const timer = waiting ? window.setInterval(work, fieldWait.retrySeconds * 1000) : undefined;
    return () => {
      window.removeEventListener('online', work);
      document.removeEventListener('visibilitychange', seen);
      window.clearInterval(timer);
    };
  }, [work, waiting]);
}

export function useField() {
  const router = useRouter();
  const pathname = usePathname();
  const page = useLocale();
  const [held, setHeld] = useState<Held | null>(null);
  const [connection, setConnection] = useState<Connection>('UNKNOWN');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [supported] = useState(() => typeof window === 'undefined' || canHold());

  const pass = useCallback(async (): Promise<Connection> => {
    const me = await get<MeResponse>('/me');
    if (!me.ok) {
      if (me.status !== 401) return 'OFFLINE';
      if (me.revoked) await forgetWhatWasRead();
      return 'SIGNED_OUT';
    }
    const owner = await recognise(me.data);
    if (!me.data.active) {
      router.replace('/account');
      return 'UNKNOWN';
    }
    if (!owner) return 'REFUSED';
    if (me.data.active.locale !== page) {
      // L'actif du code QR est après « # » : il suit le changement de langue.
      router.replace(`${pathname}${window.location.search}${window.location.hash}`, { locale: me.data.active.locale });
      return 'UNKNOWN';
    }
    const load = async () => {
      const read = await get<FieldResponse>('/field');
      return read.ok ? keepSnapshot(owner, me.data.email, read.data) : read;
    };
    const first = await load();
    if ('ok' in first) return first.status === 403 ? 'REFUSED' : 'OFFLINE';
    setHeld(await readHeld());
    await dropReceived(owner, first);
    if (!canLeave(await entriesOf(owner))) return 'ONLINE';
    const outcome = await send(owner, first.data.partBytes);
    if (outcome === 'OFFLINE') return 'OFFLINE';
    if (outcome === 'SIGNED_OUT') return 'SIGNED_OUT';
    // Ce qui vient de partir change ce que la page montre : l'arrêt, l'état d'un ordre.
    await load();
    return 'ONLINE';
  }, [router, pathname, page]);

  const refresh = useCallback(() => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    void pass()
      .then(async (found) => {
        setConnection(found);
        setHeld(await readHeld());
      })
      .finally(() => {
        running.current = false;
        setBusy(false);
      });
  }, [pass]);

  useEffect(() => {
    if (!supported) return undefined;
    const reread = () => { void readHeld().then(setHeld); };
    reread();
    refresh();
    return onFieldChange(reread);
  }, [supported, refresh]);
  useRetry(refresh, supported && canLeave(held?.entries ?? []));
  return { held, connection, busy, supported, refresh };
}

/** L'heure du serveur, estimée avec l'horloge du téléphone : une horloge fausse ne date pas mal une saisie. */
export const serverNow = ({ clockGap }: Snapshot) => new Date(Date.now() + clockGap);

/**
 * Un formulaire gardé à chaque frappe : fermé par erreur, il se retrouve tel quel. `form` dit lequel et sur quoi. Le
 * composant qui l'appelle porte ce nom comme `key`.
 */
export function useDraft<Values extends object>(owner: Owner, form: string, empty: Values) {
  const [values, setValues] = useState(empty);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [replaces, setReplaces] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let gone = false;
    void Promise.all([draftOf(owner, form), draftOf(owner, photosOf(form))]).then(([draft, kept]) => {
      if (gone) return;
      if (draft) {
        // Un champ ajouté depuis par une nouvelle version de la page garde sa valeur de départ.
        setValues((start) => ({ ...start, ...(draft.values as Partial<Values>) }));
        setReplaces(draft.replaces);
      }
      if (kept) setPhotos(kept.photos);
      setReady(true);
    });
    return () => { gone = true; };
  }, [owner, form]);
  const change = (some: Partial<Values>) => {
    const next = { ...values, ...some };
    setValues(next);
    void keepDraft({ ...owner, form, values: next, photos: [], replaces });
  };
  const changePhotos = (next: Photo[]) => {
    setPhotos(next);
    void keepDraft({ ...owner, form: photosOf(form), values: {}, photos: next, replaces: null });
  };
  /** Après l'envoi, ou quand la personne abandonne. */
  const clear = async () => {
    await dropDraft(owner, form);
    setValues(empty);
    setPhotos([]);
    setReplaces(null);
  };
  return { values, change, photos, changePhotos, replaces, ready, clear };
}
/**
 * Sur les autres pages : fait partir ce qui attend, et le rappelle en une ligne tant que ce n'est pas fait. Sans rien en
 * attente, il ne montre rien et ne demande rien au serveur.
 */
export function FieldSender() {
  const t = useTranslations('Field');
  const [held, setHeld] = useState<Held | null>(null);
  const work = useCallback(() => {
    void readHeld().then(async (now) => {
      setHeld(now);
      if (now.owner && now.snapshot && canLeave(now.entries)) await send(now.owner, now.snapshot.data.partBytes);
    });
  }, []);
  useEffect(() => {
    if (!canHold()) return undefined;
    work();
    return onFieldChange(() => { void readHeld().then(setHeld); });
  }, [work]);
  useRetry(work, held !== null && canLeave(held.entries));
  const waiting = held?.entries.filter(({ state }) => state === 'WAITING').length ?? 0;
  const refused = held?.entries.filter(({ state }) => state === 'REFUSED').length ?? 0;
  if (waiting + refused === 0) return null;
  return (
    <p className="warning field-notice" role="status">
      {waiting > 0 && t('status.waiting', { count: waiting })} {refused > 0 && t('status.refused', { count: refused })}{' '}
      <Link href="/field?view=sent">{t('status.see')}</Link>
    </p>
  );
}
