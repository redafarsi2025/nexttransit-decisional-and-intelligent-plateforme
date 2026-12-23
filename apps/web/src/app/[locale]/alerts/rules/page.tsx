import { AppShell } from '../../../../components/app-shell';
import { AlertRules } from '../../../../components/fleet/alert-registers';

export default function Page() {
  return (
    <AppShell section="alerts">
      <AlertRules />
    </AppShell>
  );
}
