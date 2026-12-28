import { AppShell } from '../../../components/app-shell';
import { WorkOrderRegister } from '../../../components/fleet/work-order-register';

export default async function Page({ searchParams }: PageProps<'/[locale]/work-orders'>) {
  const { show } = await searchParams;
  return (
    <AppShell section="workOrders">
      <WorkOrderRegister asked={show} />
    </AppShell>
  );
}
