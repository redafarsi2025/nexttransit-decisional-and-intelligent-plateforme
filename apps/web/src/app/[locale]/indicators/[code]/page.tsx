import { indicatorCodes } from '@nexttransit/contracts';
import { notFound } from 'next/navigation';
import { AppShell } from '../../../../components/app-shell';
import { IndicatorEvidence } from '../../../../components/fleet/indicators';
import { indicatorCriteria } from '../../../../components/fleet/indicator-criteria';

export default async function Page({ params, searchParams }: PageProps<'/[locale]/indicators/[code]'>) {
  const [{ code }, query] = await Promise.all([params, searchParams]);
  const known = indicatorCodes.find((one) => one === code);
  if (!known) notFound();
  const criteria = Object.fromEntries(
    indicatorCriteria.flatMap((name) => {
      const value = query[name];
      return typeof value === 'string' && value !== '' ? [[name, value]] : [];
    }),
  );
  return (
    <AppShell section="indicators">
      <IndicatorEvidence code={known} criteria={criteria} />
    </AppShell>
  );
}
