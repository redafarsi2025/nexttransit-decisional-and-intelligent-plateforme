import { AppShell } from '../../../../components/app-shell';
import { ObservationForm } from '../../../../components/fleet/alerts';

export default async function Page({ searchParams }: PageProps<'/[locale]/alerts/new'>) {
  const { asset, contract } = await searchParams;
  return (
    <AppShell section="alerts">
      <ObservationForm {...(typeof asset === 'string' ? { asset } : typeof contract === 'string' ? { contract } : {})} />
    </AppShell>
  );
}
