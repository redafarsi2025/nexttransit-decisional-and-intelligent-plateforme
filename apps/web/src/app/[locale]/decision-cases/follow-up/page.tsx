import { AppShell } from '../../../../components/app-shell';
import { FollowUpRegister } from '../../../../components/fleet/decision-follow-up';

export default function Page() {
  return (
    <AppShell section="decisions">
      <FollowUpRegister />
    </AppShell>
  );
}
