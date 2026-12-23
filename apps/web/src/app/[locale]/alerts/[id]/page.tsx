import { AppShell } from '../../../../components/app-shell';
import { AlertDetail } from '../../../../components/fleet/alert-detail';

export default async function Page({ params }: PageProps<'/[locale]/alerts/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="alerts">
      <AlertDetail id={id} />
    </AppShell>
  );
}
