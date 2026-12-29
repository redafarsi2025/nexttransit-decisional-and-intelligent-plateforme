'use client';
// Les boîtiers GPS du client, et l'équipement qui porte chacun (mission 3.44). L'exploitant attribue un boîtier au client ;
// ici, on dit sur quel équipement il est posé, et depuis quand. Le passé ne se réécrit pas : une période se ferme ou s'annule.
import type { AssetsResponse, Device, DevicesResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { ageText } from '../../lib/tracks';
import { card } from '../card';
import { Done, Submit, TimeField, useSubmit } from './asset-maintenance';
import { Failed, Instant, Labeled, Loading, nowIn, RefusalText, useLoad, type Active } from './common';
import { ShortList, useToHandle } from './views';

export function Devices({ active, onChange }: { active: Active; onChange: () => Promise<unknown> }) {
  const t = useTranslations('Positions');
  const { data, failure, reload } = useLoad<DevicesResponse>('/devices');
  const assets = useLoad<AssetsResponse>('/assets');
  const [done, setDone] = useState<string | null>(null);
  const saved = async (text: string) => {
    await Promise.all([reload(), onChange()]);
    setDone(text);
    return '';
  };
  useToHandle('devices', data?.devices.filter((one) => !currentOf(one)).length ?? 0);
  return (
    <section {...card('asset')} aria-labelledby="devices-title">
      <h2 id="devices-title">{t('devices')}</h2>
      <p className="hint">{t('devicesHint')}</p>
      {data?.mode === 'DISABLED' && <p className="warning">{t('receptionOff')}</p>}
      <Done text={done} />
      {failure && <Failed failure={failure} />}
      {!data && !failure && <Loading />}
      {data?.devices.length === 0 && <p className="muted">{t('noDevice')}</p>}
      {data && data.devices.length > 0 && (
        <ShortList items={data.devices} tall text={(one) => [one.ident, currentOf(one)?.assetCode ?? null]}>
          {(rows) => (
            <ul className="class-list devices">
              {rows.map((one) => (
                <DeviceRow key={`${one.id}-${one.periods[0]?.id ?? ''}-${String(currentOf(one) !== undefined)}`} device={one} now={data.mode === 'DISABLED' ? null : data.now} active={active} onSaved={saved} />
              ))}
            </ul>
          )}
        </ShortList>
      )}
      <datalist id="device-assets">
        {(assets.data?.items ?? []).map(({ id, internalCode, className }) => (
          <option key={id} value={internalCode}>
            {className}
          </option>
        ))}
      </datalist>
    </section>
  );
}

/** La période en cours ; `undefined` : le boîtier n'est sur aucun équipement. */
const currentOf = ({ periods }: Device) => periods.find(({ to }) => to === null);

/** `now` : l'heure du serveur ; `null`, réception éteinte : rien ne se dit du dernier signal. */
function DeviceRow({ device, now, active, onSaved }: { device: Device; now: string | null; active: Active; onSaved: (text: string) => Promise<string> }) {
  const t = useTranslations('Positions');
  const locale = useLocale();
  const current = currentOf(device);
  const instant = (value: string) => () => <Instant value={value} timeZone={active.timeZone} />;
  return (
    <li>
      <strong>
        <bdi dir="ltr" className="number">
          {device.ident}
        </bdi>
      </strong>{' '}
      {current ? (
        <span>{t.rich('carriedBy', { asset: () => <bdi>{current.assetCode}</bdi>, date: instant(current.from) })}</span>
      ) : (
        <span className="badge document-expiring">{t('carriedByNone')}</span>
      )}
      {now !== null && <span className="sub">{device.lastSignalAt === null ? t('never') : t('signal', { age: ageText(locale, device.lastSignalAt, now) })}</span>}
      <AttachForm device={device} moving={current !== undefined} active={active} onSaved={onSaved} />
      {current && <DetachForm mappingId={current.id} code={current.assetCode} active={active} onSaved={onSaved} />}
      {device.periods.length > (current ? 1 : 0) && (
        <details className="gesture">
          <summary>{t('past')}</summary>
          <ul className="legs">
            {device.periods
              .filter(({ to }) => to !== null)
              .map(({ id, assetCode, from, to }) => (
                <li key={id}>
                  <bdi>{assetCode}</bdi> : {to === from ? t('cancelled') : t.rich('period', { from: instant(from), to: instant(to ?? from) })}
                </li>
              ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function AttachForm({ device, moving, active, onSaved }: { device: Device; moving: boolean; active: Active; onSaved: (text: string) => Promise<string> }) {
  const t = useTranslations('Positions');
  const { busy, refusal, send } = useSubmit();
  const [assetCode, setAssetCode] = useState('');
  const [from, setFrom] = useState(() => nowIn(active.timeZone));
  return (
    <details className="gesture">
      <summary>{t(moving ? 'move' : 'attach')}</summary>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          send(`/devices/${device.id}/mappings`, { assetCode, from }, () => onSaved(t('attached')));
        }}
      >
        <Labeled id={`asset-${device.id}`} label={t('asset')}>
          <input id={`asset-${device.id}`} list="device-assets" required dir="ltr" autoComplete="off" value={assetCode} onChange={({ target }) => { setAssetCode(target.value); }} />
        </Labeled>
        <TimeField id={`from-${device.id}`} label={t('from')} active={active} value={from} onChange={setFrom} />
        <p className="hint">{t(moving ? 'moveHint' : 'attachHint')}</p>
        <RefusalText answer={refusal} />
        <Submit busy={busy}>{t('save')}</Submit>
      </form>
    </details>
  );
}

function DetachForm({ mappingId, code, active, onSaved }: { mappingId: string; code: string; active: Active; onSaved: (text: string) => Promise<string> }) {
  const t = useTranslations('Positions');
  const { busy, refusal, send } = useSubmit();
  const [never, setNever] = useState(false);
  const [at, setAt] = useState(() => nowIn(active.timeZone));
  return (
    <details className="gesture">
      <summary>{t('detach')}</summary>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          send(`/device-mappings/${mappingId}/end`, { at: never ? null : at }, () => onSaved(t(never ? 'cancelDone' : 'detachDone')));
        }}
      >
        <label className="check">
          <input type="checkbox" checked={never} onChange={({ target }) => { setNever(target.checked); }} />
          <span>{t.rich('neverCarried', { asset: () => <bdi>{code}</bdi> })}</span>
        </label>
        {never ? <p className="warning">{t('neverHint')}</p> : <TimeField id={`end-${mappingId}`} label={t('until')} active={active} value={at} onChange={setAt} />}
        <RefusalText answer={refusal} />
        <Submit busy={busy}>{t('save')}</Submit>
      </form>
    </details>
  );
}
