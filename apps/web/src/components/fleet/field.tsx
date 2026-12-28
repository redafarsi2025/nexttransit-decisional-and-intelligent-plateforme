'use client';
// Saisie terrain (§9.6, §31.6) : la page que le chauffeur et l'atelier ouvrent au téléphone, avec ou sans réseau, en
// scannant le code QR d'un équipement ou depuis l'écran d'accueil. Elle ne montre que ce que le téléphone garde.
import type { FieldResponse, ToSettleResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { Link, useRouter } from '../../i18n/navigation';
import { draftOf, draftsOf, dropDraft, keepDraft, onFieldChange, photosOf, type Snapshot } from '../../lib/field-store';
import type { HeldEntry, Owner } from '../../lib/outbox';
import { keepPage } from '../../lib/service-worker';
import { card } from '../card';
import { SystemBadge } from './asset-systems';
import { SeverityBadge } from './asset-maintenance';
import { Failed, Instant, Loading, MeterValue, PageHead, useLoad } from './common';
import { DefectForm, InspectionForm, OrderForms, ReadingForm, type FormProps } from './field-forms';
import { FieldQueue } from './field-queue';
import { useField, type Connection, type Held } from './field-state';
import { settleCount, ToSettle } from './to-settle';
import { ShortList, useShowView, View, Views } from './views';

const uuid = /^#([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/;
const askedAsset = () => uuid.exec(window.location.hash)?.[1] ?? null;

export function FieldPage() {
  const t = useTranslations('Field');
  const views = useTranslations('Views');
  const router = useRouter();
  const { held, connection, busy, supported, refresh } = useField();
  useEffect(() => { keepPage(); }, []);
  // Sans rien de gardé, un téléphone déconnecté n'a rien à montrer : la connexion, puis retour ici.
  const lost = connection === 'SIGNED_OUT' && held !== null && held.snapshot === null;
  useEffect(() => {
    if (lost) router.replace(`/login?next=field${window.location.hash}`);
  }, [lost, router]);
  if (!supported) return <Notice text={t('unsupported')} />;
  if (connection === 'REFUSED') return <Failed failure="access_denied" />;
  if (!held || (connection === 'UNKNOWN' && !held.snapshot) || lost) return <Loading />;
  const { owner, snapshot, entries } = held;
  const waiting = entries.filter(({ state }) => state === 'WAITING' || state === 'REFUSED').length;
  if (!owner || !snapshot) return <Notice text={`${t('empty')}${waiting > 0 ? ` ${t('status.waiting', { count: waiting })}` : ''}`} />;
  return (
    <div className="stack">
      <PageHead title={t('title')} lead={t('lead')} />
      <Status held={held} connection={connection} busy={busy} onRefresh={refresh} />
      <Views label={views('sections')} tabs={[{ id: 'enter', label: views('tab.enter') }, { id: 'sent', label: views('tab.sent') }, { id: 'settle', label: views('tab.settle') }]}>
        <FieldViews owner={owner} snapshot={snapshot} entries={entries} connection={connection} />
      </Views>
    </div>
  );
}

function Notice({ text }: { text: string }) {
  const t = useTranslations('Field');
  return (
    <div className="stack">
      <PageHead title={t('title')} />
      <p className="warning">{text}</p>
    </div>
  );
}

/** Une phrase, toujours visible : où en est l'envoi, et de quand date ce qui se lit. */
function Status({ held: { snapshot, entries, others }, connection, busy, onRefresh }: { held: Held; connection: Connection; busy: boolean; onRefresh: () => void }) {
  const t = useTranslations('Field.status');
  const count = (state: HeldEntry['state']) => entries.filter((one) => one.state === state).length;
  const waiting = count('WAITING');
  const refused = count('REFUSED');
  const quiet = connection === 'ONLINE' && waiting + refused === 0;
  return (
    <div className={quiet ? 'success' : 'warning'} role="status">
      {connection === 'OFFLINE' && <p>{t('offline')}</p>}
      {connection === 'SIGNED_OUT' && (
        <p>
          {t('signedOut')} <Link href="/login?next=field">{t('signIn')}</Link>
        </p>
      )}
      {waiting > 0 && <p>{t('waiting', { count: waiting })}</p>}
      {refused > 0 && <p>{t('refused', { count: refused })}</p>}
      {quiet && <p>{t('allSent')}</p>}
      {others > 0 && <p>{t('others', { count: others })}</p>}
      {snapshot && connection !== 'ONLINE' && <p>{t.rich('readAt', { date: () => <Instant value={snapshot.data.serverTime} timeZone={snapshot.data.timeZone} /> })}</p>}
      <button type="button" className="link" disabled={busy} aria-busy={busy} onClick={onRefresh}>
        {t(busy ? 'refreshing' : 'refresh')}
      </button>
    </div>
  );
}

const gestures = ['DEFECT', 'READING', 'INSPECTION', 'ORDERS'] as const;
type Gesture = (typeof gestures)[number];
const isGesture = (name: string | undefined): name is Gesture => gestures.some((one) => one === name);

function FieldViews({ owner, snapshot, entries, connection }: { owner: Owner; snapshot: Snapshot; entries: HeldEntry[]; connection: Connection }) {
  const showView = useShowView();
  const [chosen, setChosen] = useState(askedAsset);
  const [gesture, setGesture] = useState<Gesture>('DEFECT');
  /** La saisie refusée que la personne ne peut pas corriger tant qu'un autre formulaire est commencé. */
  const [blocked, setBlocked] = useState<string | null>(null);
  /** Change quand un brouillon est posé dans un formulaire déjà ouvert : il se relit. */
  const [version, setVersion] = useState(0);
  // Un second code scanné avec la page ouverte change seulement la partie après « # ».
  useEffect(() => {
    const scanned = () => { setChosen(askedAsset()); };
    window.addEventListener('hashchange', scanned);
    return () => { window.removeEventListener('hashchange', scanned); };
  }, []);
  const choose = (assetId: string | null) => {
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}${assetId === null ? '' : `#${assetId}`}`);
    setChosen(assetId);
  };
  /** Ouvre un formulaire commencé : « DEFECT:<actif> », ou « LABOUR:<ordre> » pour une saisie sur un ordre. */
  const open = (form: string) => {
    const [kind, id = ''] = form.split(':');
    const onOrder = !isGesture(kind);
    choose(onOrder ? (snapshot.data.workOrders.find((one) => one.id === id)?.assetId ?? null) : id);
    setGesture(onOrder ? 'ORDERS' : kind);
    setVersion((one) => one + 1);
    showView('enter');
  };
  const correct = (entry: HeldEntry) => {
    const { form, values } = entry.form as { form: string; values: Record<string, unknown> };
    void Promise.all([draftOf(owner, form), draftOf(owner, photosOf(form))]).then(async ([begun, photos]) => {
      // Un autre formulaire est commencé au même endroit : il ne s'écrase pas, la personne le finit ou l'abandonne.
      const other = begun ? begun.replaces !== entry.id : photos !== null;
      setBlocked(other ? entry.id : null);
      if (other) return;
      if (!begun) await keepDraft({ ...owner, form, values, photos: [], replaces: entry.id });
      open(form);
    });
  };
  const asset = snapshot.data.assets.find(({ id }) => id === chosen);
  const toDo = entries.filter(({ state }) => state === 'WAITING' || state === 'REFUSED').length;
  return (
    <>
      <View id="enter">
        <Drafts owner={owner} snapshot={snapshot} onOpen={open} current={asset?.id ?? null} />
        {asset ? (
          <AssetPanel key={`${asset.id}-${String(version)}`} asset={asset} owner={owner} snapshot={snapshot} entries={entries} gesture={gesture} onGesture={setGesture} onLeave={() => { choose(null); }} />
        ) : (
          <AssetPicker data={snapshot.data} unknown={chosen !== null} onChoose={choose} />
        )}
      </View>
      <View id="sent" count={toDo}>
        <FieldQueue entries={entries} snapshot={snapshot} blocked={blocked} onCorrect={correct} />
      </View>
      <SettleView snapshot={snapshot} connection={connection} />
    </>
  );
}

/** Un formulaire commencé ne s'oublie pas : il se rappelle ici tant qu'il n'est ni envoyé ni abandonné. */
function Drafts({ owner, snapshot: { data }, current, onOpen }: { owner: Owner; snapshot: Snapshot; current: string | null; onOpen: (form: string) => void }) {
  const t = useTranslations('Field.drafts');
  const kinds = useTranslations('Field.queue.kind');
  const [forms, setForms] = useState<string[]>([]);
  useEffect(() => {
    const read = () => { void draftsOf(owner).then(setForms); };
    read();
    return onFieldChange(read);
  }, [owner, current]);
  const known = forms.flatMap((form) => {
    const [kind = '', id] = form.split(':');
    const order = data.workOrders.find((one) => one.id === id);
    const asset = data.assets.find((one) => one.id === (order?.assetId ?? id));
    // Celui de l'équipement ouvert est déjà sous les yeux.
    return asset && asset.id !== current ? [{ form, kind: kind === 'PHOTO_AFTER' ? 'PHOTO' : kind, about: order ? `${asset.code} · ${String(order.number)}` : asset.code }] : [];
  });
  if (known.length === 0) return null;
  return (
    <section {...card('time')} aria-labelledby="field-drafts">
      <h2 id="field-drafts">{t('title')}</h2>
      <ul className="defect-list">
        {known.map(({ form, kind, about }) => (
          <li key={form}>
            <div className="defect-head">
              <strong>{kinds(kind as HeldEntry['kind'])}</strong> <bdi>{about}</bdi>
            </div>
            <div className="actions">
              <button type="button" onClick={() => { onOpen(form); }}>
                {t('open')}
              </button>
              <button type="button" className="link" onClick={() => { void dropDraft(owner, form).then(() => { setForms(forms.filter((one) => one !== form)); }); }}>
                {t('drop')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function AssetPicker({ data, unknown, onChoose }: { data: FieldResponse; unknown: boolean; onChoose: (assetId: string) => void }) {
  const t = useTranslations('Field.asset');
  return (
    <section {...card('asset')} aria-labelledby="field-asset">
      <h2 id="field-asset">{t('choose')}</h2>
      {unknown && (
        <p className="warning" role="alert">
          {t('unknown')}
        </p>
      )}
      <p className="hint">{t('scanHint')}</p>
      {data.assets.length === 0 ? (
        <p className="muted">{t('none')}</p>
      ) : (
        <ShortList items={data.assets} cut={data.truncated} text={({ code, className, siteName }) => [code, className, siteName]}>
          {(shown) => (
            <ul className="asset-choices">
              {shown.map(({ id, code, className, siteName }) => (
                <li key={id}>
                  <button type="button" className="secondary" onClick={() => { onChoose(id); }}>
                    <strong>
                      <bdi>{code}</bdi>
                    </strong>
                    <span className="sub">
                      <bdi>{className}</bdi> · <bdi>{siteName}</bdi>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </ShortList>
      )}
    </section>
  );
}

function AssetPanel({ gesture, onGesture, onLeave, ...props }: FormProps & { gesture: Gesture; onGesture: (gesture: Gesture) => void; onLeave: () => void }) {
  const t = useTranslations('Field.asset');
  const m = useTranslations('Maintenance');
  const { asset, snapshot } = props;
  const { timeZone, points, systems } = snapshot.data;
  const orders = snapshot.data.workOrders.filter(({ assetId }) => assetId === asset.id);
  const offered: Record<Gesture, boolean> = {
    DEFECT: asset.can.report,
    READING: asset.can.read && asset.meters.length > 0,
    INSPECTION: asset.can.inspect && points.some(({ classId }) => classId === asset.classId),
    ORDERS: orders.length > 0,
  };
  const shown = gestures.filter((one) => offered[one]);
  const current = offered[gesture] ? gesture : shown[0];
  return (
    <section {...card('workshop')} aria-labelledby="field-asset">
      <h2 id="field-asset">
        <bdi>{asset.code}</bdi>
      </h2>
      <p>
        <bdi>{asset.className}</bdi> · <bdi>{asset.siteName}</bdi>{' '}
        <button type="button" className="link" onClick={onLeave}>
          {t('change')}
        </button>
      </p>
      {asset.stoppedSince !== null && (
        <p>
          <span className="badge immobilized">{m('downtime.immobilizedSince')}</span> <Instant value={asset.stoppedSince} timeZone={timeZone} />
        </p>
      )}
      <details>
        <summary>{t('known')}</summary>
        <ul className="cells">
          {asset.meters.map(({ kind, unitCode, lastValue, lastReadAt }) => (
            <li key={kind}>
              <MeterValue value={lastValue} unitCode={unitCode} /> <span className="muted">{lastReadAt !== null && <Instant value={lastReadAt} timeZone={timeZone} />}</span>
            </li>
          ))}
          {asset.openDefects.map(({ id, severity, systemCode, observedAt }) => (
            <li key={id}>
              <SeverityBadge severity={severity} /> <SystemBadge systems={systems} code={systemCode} /> <Instant value={observedAt} timeZone={timeZone} />
            </li>
          ))}
        </ul>
        {asset.openDefects.length === 0 && <p className="muted">{t('noDefect')}</p>}
      </details>
      {current === undefined ? (
        <p className="muted">{t('nothing')}</p>
      ) : (
        <>
          <div className="filters" role="group" aria-label={t('gestures')}>
            {shown.map((one) => (
              <button key={one} type="button" className="secondary" aria-pressed={current === one} onClick={() => { onGesture(one); }}>
                {t(`gesture.${one}`)}
              </button>
            ))}
          </div>
          {current === 'DEFECT' && <DefectForm {...props} />}
          {current === 'READING' && <ReadingForm {...props} />}
          {current === 'INSPECTION' && <InspectionForm {...props} />}
          {current === 'ORDERS' && (
            <ShortList items={orders} tall>
              {(some) => (
                <ul className="defect-list">
                  {some.map((order) => (
                    <OrderForms key={order.id} {...props} order={order} />
                  ))}
                </ul>
              )}
            </ShortList>
          )}
        </>
      )}
    </section>
  );
}

/** Trancher demande les deux versions à jour : le réseau. */
function SettleView({ snapshot, connection }: { snapshot: Snapshot; connection: Connection }) {
  const t = useTranslations('Field.settle');
  const { data, failure, reload } = useLoad<ToSettleResponse>(connection === 'ONLINE' ? '/to-settle' : null);
  // Une saisie vient de partir, ou la page s'est actualisée : ce qui attend un choix a pu changer.
  const { readAt } = snapshot;
  const read = useRef(readAt);
  useEffect(() => {
    if (read.current === readAt || connection !== 'ONLINE') return;
    read.current = readAt;
    void reload();
  }, [readAt, connection, reload]);
  return (
    <View id="settle" count={data ? settleCount(data) : 0}>
      {connection !== 'ONLINE' ? (
        <p className="muted">{t('needsNetwork')}</p>
      ) : failure ? (
        <Failed failure={failure} />
      ) : !data ? (
        <Loading />
      ) : (
        <ToSettle data={data} systems={snapshot.data.systems} timeZone={snapshot.data.timeZone} onSettled={async () => { await reload(); }} />
      )}
    </View>
  );
}
