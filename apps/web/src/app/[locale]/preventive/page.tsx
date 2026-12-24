import { AppShell } from '../../../components/app-shell';
import { ServiceDues } from '../../../components/fleet/service-dues';

export default function Page() {
  return (
    <AppShell section="services">
      <ServiceDues />
    </AppShell>
  );
}
