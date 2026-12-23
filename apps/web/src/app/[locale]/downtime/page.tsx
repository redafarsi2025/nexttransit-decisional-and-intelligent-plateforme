import { AppShell } from '../../../components/app-shell';
import { DowntimeCosts } from '../../../components/fleet/downtime-costs';

export default function Page() {
  return (
    <AppShell section="downtime">
      <DowntimeCosts />
    </AppShell>
  );
}
