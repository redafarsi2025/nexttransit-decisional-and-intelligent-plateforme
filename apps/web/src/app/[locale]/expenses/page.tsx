import { AppShell } from '../../../components/app-shell';
import { ExpenseCosts } from '../../../components/fleet/expense-costs';

export default async function Page({ searchParams }: PageProps<'/[locale]/expenses'>) {
  const { from, to } = await searchParams;
  return (
    <AppShell section="expenses">
      <ExpenseCosts from={typeof from === 'string' ? from : null} to={typeof to === 'string' ? to : null} />
    </AppShell>
  );
}
