'use client';
// Où étaient les équipements qui portent un boîtier GPS (mission 3.44) : l'heure du dernier signal et son âge, la source,
// et le trajet d'un jour. Ni vitesse, ni conducteur. Une position d'essai porte sa marque partout où elle se montre.
import type { PositionsResponse, TrackResponse, VehiclePosition } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { useEffect, useMemo } from 'react';
import { Link } from '../../i18n/navigation';
import { ageText, isOld, legsOf, type Leg } from '../../lib/tracks';
import { Hypothesis } from './availability';
import { Failed, Instant, instantText, Labeled, Loading, nowIn, useLoad, type Active } from './common';
import type { PlacedVehicle } from './map-canvas';
import { ShortList } from './views';

type Located = VehiclePosition & { position: NonNullable<VehiclePosition['position']> };
/** Dessiné sur la carte : une position connue, et le boîtier encore dessus. */
export const isLocated = (one: VehiclePosition): one is Located => one.position !== null && one.detachedAt === null;

/** Les dernières positions, relues tant que la page est à l'écran. `null` : pas encore lues, ou pas le droit de les voir. */
export function usePositions(active: Active | null) {
  const mayRead = active?.permissions.includes('position.read') ?? false;
  const { data, failure, reload } = useLoad<PositionsResponse>(mayRead ? '/positions' : null);
  const seconds = data && data.mode !== 'DISABLED' ? data.refreshSeconds : null;
  useEffect(() => {
    if (seconds === null) return;
    const refresh = () => { if (!document.hidden) void reload(); };
    const timer = setInterval(refresh, seconds * 1000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [seconds, reload]);
  return { mayRead, positions: data, failure, reload };
}

/** Le jour du client, à l'heure du serveur. */
const todayOf = (active: Active, now: string) => nowIn(active.timeZone, new Date(now)).slice(0, 10);

/** Le trajet d'un équipement un jour donné ; celui du jour même suit les positions. */
export function useTrack(active: Active, positions: PositionsResponse | null, chosen: { id: string; day: string | null } | null) {
  const now = positions?.now ?? null;
  const today = now === null ? null : todayOf(active, now);
  const day = chosen?.day ?? today;
  const { data, failure, reload } = useLoad<TrackResponse>(chosen && day !== null ? `/positions/assets/${chosen.id}/track?day=${day}` : null);
  const live = day === today;
  useEffect(() => { if (live && now !== null) void reload(); }, [live, now, reload]);
  const track = data && data.assetId === chosen?.id && data.day === day ? data : null;
  const legs = useMemo(() => (track ? legsOf(track.points) : null), [track]);
  return { day, today, track, legs, failure };
}

/** Les repères de la carte. */
export function usePins(positions: PositionsResponse | null, timeZone: string): PlacedVehicle[] {
  const t = useTranslations('Positions');
  const locale = useLocale();
  return useMemo(
    () =>
      (positions?.vehicles ?? []).filter(isLocated).map(({ assetId, code, lastSignalAt, position }) => {
        const old = lastSignalAt !== null && positions !== null && isOld(lastSignalAt, positions.now, positions.silenceMinutes);
        const label = [t('pin', { code, date: instantText(locale, position.measuredAt, timeZone) }), position.trial && t('trial'), old && t('old')];
        return {
          id: assetId,
          name: code,
          latitude: position.latitude,
          longitude: position.longitude,
          mark: position.trial ? t('trial') : null,
          old,
          label: label.filter(Boolean).join(', '),
        };
      }),
    [positions, timeZone, locale, t],
  );
}

/** Ce que montre la carte, dit avant elle : rien n'est suivi, rien n'est montré, ou ce sont des positions d'essai. */
export function PositionsNotice({ mayRead, positions, failure, active }: Pick<ReturnType<typeof usePositions>, 'mayRead' | 'positions' | 'failure'> & { active: Active }) {
  const t = useTranslations('Positions');
  const map = useTranslations('Map');
  if (!mayRead) return <p className="hint">{t('notShown')}</p>;
  if (!positions) return failure ? <Failed failure={failure} /> : null;
  if (positions.mode === 'DISABLED') return <p className="hint">{map('noTracking')}</p>;
  return (
    <>
      <p className="hint">{t('lead')}</p>
      <p className="hint">
        <span className="badge trial">{t('trial')}</span> {t('trialHint')}
      </p>
      {failure && (
        <p className="warning" role="status">
          {t.rich('stale', { date: () => <Instant value={positions.now} timeZone={active.timeZone} /> })}
        </p>
      )}
    </>
  );
}

function Signal({ vehicle, positions }: { vehicle: VehiclePosition; positions: PositionsResponse }) {
  const t = useTranslations('Positions');
  const locale = useLocale();
  const { lastSignalAt, position, detachedAt } = vehicle;
  if (lastSignalAt === null) return <span className="badge">{t('never')}</span>;
  return (
    <>
      <span>{t('signal', { age: ageText(locale, lastSignalAt, positions.now) })}</span>{' '}
      {detachedAt === null && isOld(lastSignalAt, positions.now, positions.silenceMinutes) && <span className="badge signal-old">{t('old')}</span>}{' '}
      {position === null && <span className="badge">{t('noPosition')}</span>}
      {position?.trial && <span className="badge trial">{t('trial')}</span>}
    </>
  );
}

/** Les équipements qui portent un boîtier, à côté de la carte. */
export function VehicleList({ positions, only, active, onOpen }: { positions: PositionsResponse; only: string[] | null; active: Active; onOpen: (id: string) => void }) {
  const t = useTranslations('Positions');
  const shown = only === null ? positions.vehicles : positions.vehicles.filter(({ assetId }) => only.includes(assetId));
  return (
    <>
      <h3>{t(only === null ? 'vehicles' : 'group', { count: shown.length })}</h3>
      {shown.length === 0 ? (
        <p className="muted">{t('noVehicle')}</p>
      ) : (
        <>
          <SilenceHint minutes={positions.silenceMinutes} />
          <ShortList key={only?.join() ?? ''} items={shown} tall text={({ code, className, site }) => [code, className, site.name]}>
            {(rows) => (
              <ul className="class-list">
                {rows.map((one) => (
                  <li key={one.assetId}>
                    <button type="button" className="link" onClick={() => { onOpen(one.assetId); }}>
                      <bdi>{one.code}</bdi>
                    </button>{' '}
                    <span className="muted">
                      (<bdi>{one.className}</bdi>)
                    </span>
                    <span className="sub">
                      <Signal vehicle={one} positions={positions} />
                    </span>
                    {one.detachedAt !== null && <span className="sub">{t.rich('detached', { date: () => <Instant value={one.detachedAt} timeZone={active.timeZone} /> })}</span>}
                  </li>
                ))}
              </ul>
            )}
          </ShortList>
        </>
      )}
    </>
  );
}

function SilenceHint({ minutes }: { minutes: number }) {
  const t = useTranslations('Positions');
  return (
    <p className="hint">
      <Hypothesis /> {t('silenceHint', { minutes })}
    </p>
  );
}

/** Un équipement : sa dernière position, puis son trajet du jour choisi. */
export function VehiclePanel({
  vehicle,
  positions,
  trip,
  active,
  onDay,
}: {
  vehicle: VehiclePosition;
  positions: PositionsResponse;
  trip: ReturnType<typeof useTrack>;
  active: Active;
  onDay: (day: string) => void;
}) {
  const t = useTranslations('Positions');
  const locale = useLocale();
  const { position, lastSignalAt, detachedAt } = vehicle;
  return (
    <>
      <h3>
        <Link href={`/assets/${vehicle.assetId}`}>
          <bdi>{vehicle.code}</bdi>
        </Link>{' '}
        <span className="muted">
          (<bdi>{vehicle.className}</bdi>)
        </span>
      </h3>
      <p>
        <Signal vehicle={vehicle} positions={positions} />
      </p>
      {detachedAt === null && lastSignalAt !== null && isOld(lastSignalAt, positions.now, positions.silenceMinutes) && <SilenceHint minutes={positions.silenceMinutes} />}
      {detachedAt !== null && <p className="warning">{t.rich('detached', { date: () => <Instant value={detachedAt} timeZone={active.timeZone} /> })}</p>}
      <dl className="facts">
        {position && (
          <>
            <dt>{t('position')}</dt>
            <dd>
              <Instant value={position.measuredAt} timeZone={active.timeZone} />
              <span className="sub">{ageText(locale, position.measuredAt, positions.now)}</span>
              <span className="sub">
                <bdi dir="ltr" className="number">
                  {position.latitude.toFixed(5)}, {position.longitude.toFixed(5)}
                </bdi>
              </span>
            </dd>
          </>
        )}
        {lastSignalAt !== null && lastSignalAt !== position?.measuredAt && (
          <>
            <dt>{t('lastSignal')}</dt>
            <dd>
              <Instant value={lastSignalAt} timeZone={active.timeZone} />
              <span className="sub">{t('withoutPosition')}</span>
            </dd>
          </>
        )}
        {position && (
          <>
            <dt>{t('source')}</dt>
            <dd>
              {t(`sources.${position.source}`)} {position.trial && <span className="badge trial">{t('trial')}</span>}
            </dd>
          </>
        )}
        <dt>{t('site')}</dt>
        <dd>
          <bdi>{vehicle.site.name}</bdi>
        </dd>
      </dl>
      {position === null && <p className="hint">{t('onItsSite')}</p>}
      <Trip trip={trip} active={active} onDay={onDay} />
    </>
  );
}

function Trip({ trip: { day, today, track, legs, failure }, active, onDay }: { trip: ReturnType<typeof useTrack>; active: Active; onDay: (day: string) => void }) {
  const t = useTranslations('Positions');
  if (day === null || today === null) return null;
  return (
    <>
      <h3>{t('trip')}</h3>
      <Labeled id="track-day" label={t('day')}>
        <input id="track-day" type="date" dir="ltr" required max={today} value={day} onChange={({ target }) => { if (target.validity.valid) onDay(target.value); }} />
      </Labeled>
      {failure && <Failed failure={failure} />}
      {!track && !failure && <Loading />}
      {track && legs && (
        <div role="status">
          {legs.length === 0 ? <p className="muted">{t('noTrip')}</p> : <p>{t('received', { count: track.received })}</p>}
        </div>
      )}
      {track && legs && legs.length > 1 && (
        <p className="hint">
          <Hypothesis /> {t('gaps', { count: legs.length - 1, minutes: track.silenceMinutes })}
        </p>
      )}
      {legs && legs.length > 0 && (
        <ShortList key={day} items={legs}>
          {(rows) => (
            <ul className="legs">
              {rows.map((leg) => (
                <li key={leg.from}>
                  <LegHours leg={leg} timeZone={active.timeZone} />
                </li>
              ))}
            </ul>
          )}
        </ShortList>
      )}
    </>
  );
}

function LegHours({ leg: { from, to }, timeZone }: { leg: Leg; timeZone: string }) {
  const t = useTranslations('Positions');
  const locale = useLocale();
  /** Dans la même minute, une seule heure se lit. */
  const same = Math.floor(Date.parse(from) / 60_000) === Math.floor(Date.parse(to) / 60_000);
  const hour = (value: string) => () => <time dateTime={value}>{new Intl.DateTimeFormat(locale, { timeStyle: 'short', timeZone }).format(new Date(value))}</time>;
  return <>{t.rich(same ? 'once' : 'leg', { from: hour(from), to: hour(to) })}</>;
}
