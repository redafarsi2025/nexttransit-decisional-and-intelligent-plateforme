import { AppShell } from '../../../components/app-shell';
import { IndicatorRegistry } from '../../../components/fleet/indicators';

export default function Page() {
  return (
    <AppShell section="indicators">
      <IndicatorRegistry />
    </AppShell>
  );
}
