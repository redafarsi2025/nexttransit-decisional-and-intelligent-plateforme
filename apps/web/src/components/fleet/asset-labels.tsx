'use client';
// Les étiquettes à coller sur les équipements : un code QR, lu par l'appareil photo du téléphone, qui ouvre la saisie
// terrain sur cet équipement. Le code ne porte qu'une adresse et un identifiant : sans compte, il n'ouvre rien.
import type { AssetsResponse } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';
import { card } from '../card';
import { QrCode } from '../qr-code';
import { Failed, Loading, PageHead, useActive, useLoad } from './common';
import { ShortList } from './views';

const asked = () => new URLSearchParams(window.location.search).get('asset');

export function AssetLabels() {
  const { active, failure } = useActive();
  const { data, failure: loadFailure } = useLoad<AssetsResponse>(active ? '/assets' : null);
  const problem = failure ?? loadFailure;
  if (problem) return <Failed failure={problem} />;
  if (!active || !data) return <Loading />;
  return <Labels data={data} />;
}

function Labels({ data }: { data: AssetsResponse }) {
  const t = useTranslations('Field.labels');
  const [first] = useState(asked);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set(first === null ? [] : [first]));
  // Un équipement sorti du parc ne reçoit plus de saisie.
  const items = data.items.filter(({ lifecycle }) => lifecycle !== 'RETIRED');
  const printed = items.filter(({ id }) => chosen.has(id));
  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (!next.delete(id)) next.add(id);
    setChosen(next);
  };
  return (
    <div className="stack">
      <div className="screen-only stack">
        <p>
          <Link href="/assets">{t('back')}</Link>
        </p>
        <PageHead title={t('title')} lead={t('lead')}>
          <button type="button" disabled={printed.length === 0} onClick={() => { window.print(); }}>
            {t('print', { count: printed.length })}
          </button>
        </PageHead>
        <section {...card('asset')} aria-labelledby="label-choice">
          <h2 id="label-choice">{t('choose')}</h2>
          <div className="filters">
            <button type="button" className="secondary" onClick={() => { setChosen(new Set(items.map(({ id }) => id))); }}>
              {t('all', { count: items.length })}
            </button>
            <button type="button" className="secondary" disabled={chosen.size === 0} onClick={() => { setChosen(new Set()); }}>
              {t('noneChosen')}
            </button>
          </div>
          {items.length === 0 ? (
            <p className="muted">{t('empty')}</p>
          ) : (
            <ShortList items={items} cut={data.truncated} text={({ internalCode, className, siteName }) => [internalCode, className, siteName]}>
              {(shown) => (
                <ul className="cells">
                  {shown.map(({ id, internalCode, className, siteName }) => (
                    <li key={id}>
                      <label className="check">
                        <input type="checkbox" checked={chosen.has(id)} onChange={() => { toggle(id); }} />
                        <strong>
                          <bdi>{internalCode}</bdi>
                        </strong>
                        <span className="muted">
                          <bdi>{className}</bdi> · <bdi>{siteName}</bdi>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
              )}
            </ShortList>
          )}
          <p className="hint">{t('addressHint', { address: window.location.origin })}</p>
        </section>
      </div>
      <ul className="labels" aria-label={t('title')}>
        {printed.map(({ id, internalCode, className }) => (
          <li key={id}>
            <QrCode value={`${window.location.origin}/field#${id}`} label={t('code', { code: internalCode })} />
            <strong>
              <bdi>{internalCode}</bdi>
            </strong>
            <span>
              <bdi>{className}</bdi>
            </span>
            <span className="sub">{t('scan')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
