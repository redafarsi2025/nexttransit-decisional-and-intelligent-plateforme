import { AppShell } from '../../../components/app-shell';
import { DecisionCaseRegister } from '../../../components/fleet/decision-cases';

export default function Page() {
  return (
    <AppShell section="decisions">
      <DecisionCaseRegister />
    </AppShell>
  );
}
