import { AppShell } from '../../../components/app-shell';
import { ExceptionRegister } from '../../../components/fleet/alert-registers';

export default function Page() {
  return (
    <AppShell section="alerts">
      <ExceptionRegister />
    </AppShell>
  );
}
