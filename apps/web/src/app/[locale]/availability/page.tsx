import { AppShell } from '../../../components/app-shell';
import { FleetAvailability } from '../../../components/fleet/availability';

export default function Page() {
  return (
    <AppShell section="availability">
      <FleetAvailability />
    </AppShell>
  );
}
