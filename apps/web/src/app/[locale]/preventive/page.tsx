import { AppShell } from '../../../components/app-shell';
import { ServiceDues } from '../../../components/fleet/service-dues';

export default async function Page({ searchParams }: PageProps<'/[locale]/preventive'>) {
  const { show, state } = await searchParams;
  return (
    <AppShell section="services">
      <ServiceDues key={JSON.stringify([show, state])} asked={{ show, state }} />
    </AppShell>
  );
}
