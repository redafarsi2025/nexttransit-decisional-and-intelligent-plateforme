import { AppShell } from '../../../../components/app-shell';
import { FleetSettings } from '../../../../components/fleet/fleet-settings';

export default function Page() {
  return (
    <AppShell section="settings">
      <FleetSettings />
    </AppShell>
  );
}
