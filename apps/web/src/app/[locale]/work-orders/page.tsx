import { AppShell } from '../../../components/app-shell';
import { WorkOrderRegister } from '../../../components/fleet/work-order-register';

export default async function Page({ searchParams }: PageProps<'/[locale]/work-orders'>) {
  const { show, defects, view } = await searchParams;
  return (
    <AppShell section={view === 'triage' ? 'triage' : 'workOrders'}>
      <WorkOrderRegister key={JSON.stringify([show, defects, view])} asked={{ show, defects }} />
    </AppShell>
  );
}
