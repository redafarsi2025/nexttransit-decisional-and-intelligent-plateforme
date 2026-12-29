import { AppShell } from '../../../components/app-shell';
import { SignalsRegister } from '../../../components/fleet/signals';

export default function Page() {
  return (
    <AppShell section="signals">
      <SignalsRegister />
    </AppShell>
  );
}
