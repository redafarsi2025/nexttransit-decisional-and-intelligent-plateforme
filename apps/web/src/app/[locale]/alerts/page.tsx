import { AppShell } from '../../../components/app-shell';
import { AlertRegister } from '../../../components/fleet/alerts';

export default function Page() {
  return (
    <AppShell section="alerts">
      <AlertRegister />
    </AppShell>
  );
}
