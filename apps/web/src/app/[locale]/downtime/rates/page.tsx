import { AppShell } from '../../../../components/app-shell';
import { DowntimeRates } from '../../../../components/fleet/downtime-rates';

export default function Page() {
  return (
    <AppShell section="downtime">
      <DowntimeRates />
    </AppShell>
  );
}
