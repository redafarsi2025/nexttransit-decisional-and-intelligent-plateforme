'use client';
// Les fichiers joints à un enregistrement comme preuves (mission 3.36). Un fichier ne part qu'à l'envoi ; le serveur le
// contrôle avant de le garder, et chaque ouverture passe par un lien signé demandé à ce moment-là.
import {
  attachmentTypes,
  photoNatures,
  type AttachmentLinkResponse,
  type AttachmentNature,
  type AttachmentsResponse,
  type AttachmentTargetKind,
} from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { download, post, type Answer } from '../../lib/api';
import { base64Of } from '../../lib/files';
import { card } from '../card';
import { Done, Submit } from './asset-maintenance';
import { Failed, Instant, Labeled, Loading, RefusalText, useLoad, type Active } from './common';
import { ReasonForm } from './documents';
import { ShortList } from './views';

type Attached = AttachmentsResponse['items'][number];
interface Target {
  target: AttachmentTargetKind;
  targetId: string;
  active: Active;
}

/** Une carte entière, dans l'onglet de l'enregistrement. */
export function AttachmentsCard(props: Target) {
  const t = useTranslations('Attachments');
  return (
    <section {...card('evidence')} aria-labelledby="attachments-title">
      <h2 id="attachments-title">{t('title')}</h2>
      <Files {...props} />
    </section>
  );
}

/** Replié sous une ligne de liste : rien n'est demandé au serveur avant de l'ouvrir. */
export function AttachedFiles(props: Target) {
  const t = useTranslations('Attachments');
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary>{t('title')}</summary>
      {opened && <Files {...props} />}
    </details>
  );
}

function Files({ target, targetId, active }: Target) {
  const t = useTranslations('Attachments');
  const { data, failure, reload } = useLoad<AttachmentsResponse>(`/attachments?target=${target}&targetId=${targetId}`);
  if (failure) return <Failed failure={failure} />;
  if (!data) return <Loading />;
  const kept = data.items.filter(({ withdrawn }) => withdrawn === null);
  return (
    <>
      {target === 'WORK_ORDER' && <p>{t(kept.some(({ nature }) => nature === 'PHOTO_AFTER') ? 'photoAfter' : 'noPhotoAfter')}</p>}
      {data.pricesHidden && <p className="hint">{t('pricesHidden')}</p>}
      {data.items.length === 0 ? (
        !data.pricesHidden && <p className="muted">{t('none')}</p>
      ) : (
        <ShortList items={data.items} tall>
          {(shown) => (
            <ul className="defect-list">
              {shown.map((one) => (
                <FileItem key={one.id} one={one} active={active} onChanged={reload} />
              ))}
            </ul>
          )}
        </ShortList>
      )}
      {data.canAdd && <AttachForm target={target} targetId={targetId} data={data} onSaved={reload} />}
    </>
  );
}

function FileItem({ one, active, onChanged }: { one: Attached; active: Active; onChanged: () => Promise<unknown> }) {
  const t = useTranslations('Attachments');
  const { withdrawn } = one;
  return (
    <li>
      <div className="defect-head">
        <span className="badge">{t(`nature.${one.nature}`)}</span>
        {withdrawn && <span className="badge defect-rejected">{t('withdrawn')}</span>}
      </div>
      <p className="description">
        <bdi>{one.fileName}</bdi>
      </p>
      <p className="hint">
        <FileSize bytes={one.sizeBytes} /> ·{' '}
        {t.rich('added', { name: () => <bdi>{one.addedBy ?? t('formerMember')}</bdi>, date: () => <Instant value={one.addedAt} timeZone={active.timeZone} /> })}
      </p>
      {withdrawn ? (
        <p className="hint">
          {t.rich('withdrawnBy', {
            name: () => <bdi>{withdrawn.by ?? t('formerMember')}</bdi>,
            date: () => <Instant value={withdrawn.at} timeZone={active.timeZone} />,
            reason: () => <bdi>{withdrawn.reason}</bdi>,
          })}
        </p>
      ) : (
        <OpenFile id={one.id} name={one.fileName} />
      )}
      {one.canWithdraw && (
        <ReasonForm
          id={`withdraw-file-${one.id}`}
          open={t('withdraw')}
          label={t('withdrawReason')}
          hint={t('withdrawHint')}
          submit={t('withdrawSubmit')}
          path={`/attachments/${one.id}/withdrawal`}
          onDone={onChanged}
        />
      )}
    </li>
  );
}

/** « 1,4 Mo », dans la langue de la page. */
function FileSize({ bytes }: { bytes: number }) {
  const locale = useLocale();
  const [unit, size] = bytes < 1024 * 1024 ? (['kilobyte', bytes / 1024] as const) : (['megabyte', bytes / 1024 / 1024] as const);
  const format = new Intl.NumberFormat(locale, { numberingSystem: 'latn', style: 'unit', unit, maximumFractionDigits: unit === 'kilobyte' ? 0 : 1 });
  // Un fichier plus petit qu'un kilo-octet n'est pas vide.
  return <bdi className="number">{format.format(unit === 'kilobyte' ? Math.ceil(size) : size)}</bdi>;
}

/** Ouvre une image sur place, télécharge un document. Le lien se demande à chaque fois : il ne vaut qu'un instant. */
export function OpenFile({ id, name }: { id: string; name: string }) {
  const t = useTranslations('Attachments');
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [held, setHeld] = useState<{ address: string; image: boolean } | null>(null);
  // Le fichier quitte la mémoire du navigateur avec l'écran, ou quand la personne le ferme ou en demande un autre.
  useEffect(() => () => { if (held !== null) URL.revokeObjectURL(held.address); }, [held]);
  const image = held?.image === true ? held.address : null;
  const open = async () => {
    setBusy(true);
    setRefusal(null);
    const link = await post<AttachmentLinkResponse>(`/attachments/${id}/link`);
    const file = link.ok ? await download(link.data.path) : link;
    setBusy(false);
    if (!file.ok) {
      setRefusal(file);
      return;
    }
    const address = URL.createObjectURL(file.data);
    const isImage = file.data.type.startsWith('image/');
    setHeld({ address, image: isImage });
    if (isImage) return;
    const anchor = document.createElement('a');
    anchor.href = address;
    anchor.download = name;
    anchor.click();
  };
  return (
    <>
      <button
        type="button"
        className="link"
        disabled={busy}
        aria-busy={busy}
        onClick={() => {
          if (image === null) void open();
          else setHeld(null);
        }}
      >
        {t(image === null ? 'open' : 'close')}
        <span className="visually-hidden"> {name}</span>
      </button>
      <RefusalText answer={refusal} />
      {image !== null && <img className="attached-image" src={image} alt={name} />}
    </>
  );
}

/** Une photo est une image ; tout autre fichier peut aussi être un PDF. */
const accepted = (nature: AttachmentNature | undefined) =>
  attachmentTypes.filter((type) => nature === undefined || !photoNatures.includes(nature) || type.startsWith('image/')).join(',');

function AttachForm({ target, targetId, data, onSaved }: Omit<Target, 'active'> & { data: AttachmentsResponse; onSaved: () => Promise<unknown> }) {
  const t = useTranslations('Attachments');
  const locale = useLocale();
  const [nature, setNature] = useState<AttachmentNature | undefined>(data.natures[0]);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const megabytes = new Intl.NumberFormat(locale, { numberingSystem: 'latn', style: 'unit', unit: 'megabyte', maximumFractionDigits: 1 });
  const refused = (rule: string): Answer<unknown> => ({ ok: false, status: 422, error: 'rule_violated', rule });
  const send = async (chosen: File) => {
    setBusy(true);
    setRefusal(null);
    setDone(null);
    // Trop lourd : la personne le sait tout de suite, sans attendre un envoi inutile sur un réseau lent.
    const answer =
      chosen.size > data.maxBytes
        ? refused('evidence.file_too_large')
        : await base64Of(chosen).then(
            (content) => post('/attachments', { target, targetId, nature, fileName: chosen.name, content }),
            () => refused('evidence.file_unreadable'),
          );
    setBusy(false);
    if (!answer.ok) {
      setRefusal(answer.status === 413 ? refused('evidence.file_too_large') : answer);
      return;
    }
    setFile(null);
    if (field.current) field.current.value = '';
    setDone(t('saved'));
    await onSaved();
  };
  const id = (name: string) => `${name}-${targetId}`;
  return (
    <details>
      <summary>{t('add')}</summary>
      <form
        aria-label={t('add')}
        onSubmit={(event) => {
          event.preventDefault();
          if (file && !busy) void send(file);
        }}
      >
        <div className="grid-2">
          <Labeled id={id('file-nature')} label={t('natureLabel')}>
            <select id={id('file-nature')} value={nature} onChange={(event) => { setNature(event.target.value as AttachmentNature); }}>
              {data.natures.map((one) => (
                <option key={one} value={one}>
                  {t(`nature.${one}`)}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled id={id('file')} label={t('file')} hint={t('fileHint', { size: megabytes.format(data.maxBytes / 1024 / 1024) })}>
            <input
              ref={field}
              id={id('file')}
              type="file"
              required
              accept={accepted(nature)}
              aria-describedby={`${id('file')}-hint`}
              onChange={(event) => { setFile(event.target.files?.[0] ?? null); }}
            />
          </Labeled>
        </div>
        <p className="hint">{t('privacy')}</p>
        <RefusalText answer={refusal} />
        <Done text={done} />
        <Submit busy={busy}>{t('submit')}</Submit>
      </form>
    </details>
  );
}
