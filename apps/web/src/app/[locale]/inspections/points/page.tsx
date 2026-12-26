import { AppShell } from '../../../../components/app-shell';
import { MeasurementPoints } from '../../../../components/fleet/measurement-points';

export default function Page() {
  return (
    <AppShell section="inspections">
      <MeasurementPoints />
    </AppShell>
  );
}
