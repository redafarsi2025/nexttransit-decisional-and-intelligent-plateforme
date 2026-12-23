import { AppShell } from '../../../../components/app-shell';
import { ExpenseSettings } from '../../../../components/fleet/expense-settings';

export default function Page() {
  return (
    <AppShell section="expenses">
      <ExpenseSettings />
    </AppShell>
  );
}
