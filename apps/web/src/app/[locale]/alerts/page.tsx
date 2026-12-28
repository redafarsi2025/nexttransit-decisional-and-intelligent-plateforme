import { AppShell } from '../../../components/app-shell';
import { AlertRegister } from '../../../components/fleet/alerts';

export default async function Page({ searchParams }: PageProps<'/[locale]/alerts'>) {
  const { scope, severity } = await searchParams;
  return (
    <AppShell section="alerts">
      <AlertRegister key={JSON.stringify([scope, severity])} asked={{ scope, severity }} />
    </AppShell>
  );
}
