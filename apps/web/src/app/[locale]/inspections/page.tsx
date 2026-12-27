import { AppShell } from '../../../components/app-shell';
import { MeasurementsToWatch } from '../../../components/fleet/measurements-to-watch';

export default function Page() {
  return (
    <AppShell section="inspections">
      <MeasurementsToWatch />
    </AppShell>
  );
}
