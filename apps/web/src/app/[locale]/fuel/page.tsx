import { AppShell } from '../../../components/app-shell';
import { FuelOverview } from '../../../components/fleet/fuel';

export default function Page() {
  return (
    <AppShell section="fuel">
      <FuelOverview />
    </AppShell>
  );
}
