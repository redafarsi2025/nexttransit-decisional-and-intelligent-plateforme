'use client';
// Ce que l'entreprise suit : ses sortes de documents, son préavis, et ce que chaque classe d'équipement doit avoir.
// Rien n'est créé ni proposé d'office : sans préavis « bientôt » ne se juge pas, sans exigence rien n'est « absent ».
import { documentNatures, documentNoticeMaximum, textLimits, type DocumentNature, type DocumentTypesResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { post } from '../../lib/api';
import { card } from '../card';
import { Failed, Labeled, Loading, PageHead, RefusalText, useActive, useLoad } from './common';
import { SubmitButton, useSend } from './fleet-settings';
import { ShortList, View, Views } from './views';

type Type = DocumentTypesResponse['items'][number];
const notice = (text: string) => (text === '' ? null : Number(text));

export function DocumentSettings() {
  const t = useTranslations('Documents.settings');
  const views = useTranslations('Views');
  const { active, failure } = useActive();
  const { data, failure: loadFailure, reload } = useLoad<DocumentTypesResponse>(active ? '/document-types' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  const open = data.items.filter(({ closed }) => !closed);
  const closed = data.items.filter((one) => one.closed);
  return (
    <div className="stack">
      <p>
        <Link href="/documents">{t('back')}</Link>
      </p>
      <PageHead title={t('title')} lead={t('lead')} />
      <Views label={views('sections')} tabs={[{ id: 'types', label: views('tab.types') }, { id: 'required', label: views('tab.required') }]}>
        <View id="types">
          <section {...card('organization')} aria-labelledby="document-types">
            <h2 id="document-types">{t('typesTitle')}</h2>
            {open.length === 0 ? (
              <p className="muted">{t('noTypes')}</p>
            ) : (
              <ul className="class-list">
                {open.map((type) => (
                  <TypeLine key={type.id} type={type} canManage={data.canManage} onChange={reload} />
                ))}
              </ul>
            )}
            {closed.length > 0 && <p className="hint">{t('closed', { list: closed.map(({ name }) => name).join(' · ') })}</p>}
            {data.canManage ? <NewType onSaved={reload} /> : <p className="hint">{t('readOnly')}</p>}
          </section>
        </View>
        <View id="required">
          <section {...card('asset')} aria-labelledby="document-requirements">
            <h2 id="document-requirements">{t('requiredTitle')}</h2>
            <p className="hint">{t('requiredLead')}</p>
            {open.length === 0 || data.classes.length === 0 ? (
              <p className="muted">{t(data.classes.length === 0 ? 'noClasses' : 'noTypes')}</p>
            ) : (
              <ShortList items={data.classes} tall text={({ name }) => [name]}>
                {(shown) => shown.map((one) => (
                <fieldset key={one.id}>
                  <legend>
                    <bdi>{one.name}</bdi>
                  </legend>
                  <div className="checks">
                    {open.map((type) => (
                      <Requirement key={type.id} type={type} classId={one.id} canManage={data.canManage} onChange={reload} />
                    ))}
                  </div>
                </fieldset>
                ))}
              </ShortList>
            )}
          </section>
        </View>
      </Views>
    </div>
  );
}

function Requirement({ type, classId, canManage, onChange }: { type: Type; classId: string; canManage: boolean; onChange: () => Promise<unknown> }) {
  const { busy, refusal, send } = useSend();
  const required = type.requiredFor.some((id) => id === classId);
  return (
    <>
      <label className="check">
        <input
          type="checkbox"
          disabled={!canManage || busy}
          checked={required}
          onChange={send(
            () => post('/document-requirements', { classId, typeId: type.id, required: !required }),
            async () => {
              await onChange();
            },
          )}
        />
        <bdi>{type.name}</bdi>
      </label>
      <RefusalText answer={refusal} />
    </>
  );
}

function TypeLine({ type, canManage, onChange }: { type: Type; canManage: boolean; onChange: () => Promise<unknown> }) {
  const t = useTranslations('Documents.settings');
  const nature = useTranslations('Documents.nature');
  const [days, setDays] = useState(type.noticeDays === null ? '' : String(type.noticeDays));
  const [closing, setClosing] = useState(false);
  const change = useSend();
  const closure = useSend();
  const id = `notice-${type.id}`;
  const refresh = async () => {
    await onChange();
  };
  return (
    <li>
      <p className="class-name">
        <bdi>{type.name}</bdi> {nature(type.nature) !== type.name && <span className="muted">({nature(type.nature)})</span>}
      </p>
      <p className="hint">{type.noticeDays === null ? t('noNotice') : t('notice', { days: type.noticeDays })}</p>
      {canManage && (
        <form className="inline-form" onSubmit={change.send(() => post(`/document-types/${type.id}/notice`, { noticeDays: notice(days) }), refresh)}>
          <Labeled id={id} label={t('noticeLabel')} hint={t('noticeHint')}>
            <input id={id} type="number" min={0} max={documentNoticeMaximum} step={1} dir="ltr" aria-describedby={`${id}-hint`} value={days} onChange={(event) => { setDays(event.target.value); }} />
          </Labeled>
          <RefusalText answer={change.refusal} />
          <div className="actions">
            <SubmitButton busy={change.busy} label={t('saveNotice')} />
            {!closing && (
              <button type="button" className="link" onClick={() => { setClosing(true); }}>
                {t('close')}
              </button>
            )}
          </div>
        </form>
      )}
      {closing && (
        <form className="inline-form" onSubmit={closure.send(() => post(`/document-types/${type.id}/closure`), refresh)}>
          <p>{t('closeWarning')}</p>
          <RefusalText answer={closure.refusal} />
          <div className="actions">
            <SubmitButton busy={closure.busy} label={t('closeConfirm')} />
            <button type="button" className="secondary" onClick={() => { setClosing(false); }}>
              {t('cancel')}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

function NewType({ onSaved }: { onSaved: () => Promise<unknown> }) {
  const t = useTranslations('Documents.settings');
  const natures = useTranslations('Documents.nature');
  const fleet = useTranslations('Fleet');
  const [nature, setNature] = useState<DocumentNature | ''>('');
  const [name, setName] = useState('');
  const [days, setDays] = useState('');
  const { busy, refusal, send } = useSend();
  return (
    <form
      onSubmit={send(
        () => post('/document-types', { nature, name, noticeDays: notice(days) }),
        async () => {
          setNature('');
          setName('');
          setDays('');
          await onSaved();
        },
      )}
    >
      <h3>{t('newType')}</h3>
      <div className="grid-2">
        <Labeled id="type-nature" label={t('nature')}>
          <select id="type-nature" required value={nature} onChange={(event) => { setNature(event.target.value as DocumentNature | ''); }}>
            <option value="">{fleet('choose')}</option>
            {documentNatures.map((one) => (
              <option key={one} value={one}>
                {natures(one)}
              </option>
            ))}
          </select>
        </Labeled>
        <Labeled id="type-name" label={t('name')} hint={t('nameHint')}>
          <input id="type-name" required maxLength={textLimits.name} dir="auto" aria-describedby="type-name-hint" value={name} onChange={(event) => { setName(event.target.value); }} />
        </Labeled>
        <Labeled id="type-notice" label={t('noticeLabel')} hint={t('noticeHint')}>
          <input id="type-notice" type="number" min={0} max={documentNoticeMaximum} step={1} dir="ltr" aria-describedby="type-notice-hint" value={days} onChange={(event) => { setDays(event.target.value); }} />
        </Labeled>
      </div>
      <RefusalText answer={refusal} />
      <div className="actions">
        <SubmitButton busy={busy} label={t('create')} />
      </div>
    </form>
  );
}
