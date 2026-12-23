import { AppShell } from '../../../../../components/app-shell';
import { FrozenIndicator } from '../../../../../components/fleet/indicators';

export default async function Page({ params, searchParams }: PageProps<'/[locale]/indicators/results/[id]'>) {
  const [{ id }, { part, page }] = await Promise.all([params, searchParams]);
  return (
    <AppShell section="indicators">
      <FrozenIndicator id={id} part={typeof part === 'string' ? part : null} page={typeof page === 'string' ? page : null} />
    </AppShell>
  );
}
