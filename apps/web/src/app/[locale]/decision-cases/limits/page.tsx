import { AppShell } from '../../../../components/app-shell';
import { ApprovalLimits } from '../../../../components/fleet/decision-follow-up';

export default function Page() {
  return (
    <AppShell section="decisions">
      <ApprovalLimits />
    </AppShell>
  );
}
