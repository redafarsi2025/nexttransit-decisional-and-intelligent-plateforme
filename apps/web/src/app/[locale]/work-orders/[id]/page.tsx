import { AppShell } from '../../../../components/app-shell';
import { WorkOrderDetail } from '../../../../components/fleet/work-orders';

export default async function Page({ params }: PageProps<'/[locale]/work-orders/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="assets">
      <WorkOrderDetail id={id} />
    </AppShell>
  );
}
