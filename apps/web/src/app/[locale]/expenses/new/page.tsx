import { AppShell } from '../../../../components/app-shell';
import { ExpenseForm } from '../../../../components/fleet/expense-form';

export default function Page() {
  return (
    <AppShell section="expenses">
      <ExpenseForm />
    </AppShell>
  );
}
