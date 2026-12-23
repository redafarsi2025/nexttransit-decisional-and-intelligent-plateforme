'use client';
// Sous un chiffre du registre, sur n'importe quel écran : sa formule, sa version, et le panneau qui l'explique.
import type { IndicatorCode } from '@nexttransit/contracts';
import { useTranslations } from 'next-intl';
import { Link } from '../../i18n/navigation';
import { indicatorHref, type IndicatorCriteria } from './indicator-criteria';

export function DefinitionLink({ code, version, criteria }: { code: IndicatorCode; version: number; criteria: IndicatorCriteria }) {
  const t = useTranslations('Indicators');
  const definition = t('definition', { code, version: String(version) });
  return <Link href={indicatorHref(code, criteria)}>{t('definitionLink', { definition })}</Link>;
}
