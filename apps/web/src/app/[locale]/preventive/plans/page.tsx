import { AppShell } from '../../../../components/app-shell';
import { ServicePlans } from '../../../../components/fleet/service-plans';

export default function Page() {
  return (
    <AppShell section="services">
      <ServicePlans />
    </AppShell>
  );
}
