import { AppShell } from '../../../components/app-shell';
import { CustodyOverview } from '../../../components/fleet/custody';

export default function Page() {
  return (
    <AppShell section="custody">
      <CustodyOverview />
    </AppShell>
  );
}
