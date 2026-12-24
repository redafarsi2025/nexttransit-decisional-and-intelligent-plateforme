'use client';
// Le système touché (mission 3.3) : freins, moteur, hydraulique… La liste et ses libellés viennent de la base, dans les
// trois langues ; « Je ne sais pas » est une réponse, jamais un oubli.
import type { AssetSystemsResponse } from '@nexttransit/contracts';
import { useLocale, useTranslations } from 'next-intl';
import { Labeled } from './common';

export type Systems = AssetSystemsResponse['items'];

/** La réponse « Je ne sais pas » dans le champ ; ce n'est pas un code : ils sont en majuscules. */
const unknown = 'unknown';
/** Valeur de départ du champ pour un système déjà enregistré. */
export const systemAnswer = (code: string | null): string => code ?? unknown;
/** Ce que l'API reçoit : le code, ou `null` quand la personne ne sait pas. */
export const systemCodeOf = (answer: string): string | null => (answer === unknown ? null : answer);

/** Le nom d'un système dans la langue de la page ; `null` se dit « non précisé ». */
export function useSystemName(systems: Systems): (code: string | null) => string {
  const t = useTranslations('Maintenance.system');
  const locale = useLocale();
  return (code) => (code === null ? t('unspecified') : (systems.find((one) => one.code === code)?.label[locale] ?? t('unlisted')));
}

export function SystemBadge({ systems, code }: { systems: Systems; code: string | null }) {
  const name = useSystemName(systems);
  return <span className="badge">{name(code)}</span>;
}

export function SystemField({
  id,
  label,
  hint,
  systems,
  value,
  onChange,
}: {
  id: string;
  label: string;
  hint: string;
  systems: Systems;
  value: string;
  onChange: (answer: string) => void;
}) {
  const t = useTranslations('Maintenance.system');
  const fleet = useTranslations('Fleet');
  const locale = useLocale();
  return (
    <Labeled id={id} label={label} hint={hint}>
      <select id={id} required aria-describedby={`${id}-hint`} value={value} onChange={(event) => { onChange(event.target.value); }}>
        <option value="">{fleet('choose')}</option>
        <option value={unknown}>{t('unknown')}</option>
        {systems
          // Un système retiré ne se choisit plus ; il reste montré s'il est déjà la réponse.
          .filter(({ code, retired }) => !retired || code === value)
          .map(({ code, label: name, examples }) => (
            <option key={code} value={code}>
              {examples === null ? name[locale] : t('option', { system: name[locale], examples: examples[locale] })}
            </option>
          ))}
      </select>
    </Labeled>
  );
}
