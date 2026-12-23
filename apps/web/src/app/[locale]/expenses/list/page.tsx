import { AppShell } from '../../../../components/app-shell';
import { criteria, type Criteria } from '../../../../components/fleet/expense-criteria';
import { ExpenseList } from '../../../../components/fleet/expense-list';

export default async function Page({ searchParams }: PageProps<'/[locale]/expenses/list'>) {
  const asked = await searchParams;
  const query: Criteria = {};
  for (const name of criteria) {
    const value = asked[name];
    if (typeof value === 'string' && value !== '') query[name] = value;
  }
  return (
    <AppShell section="expenses">
      <ExpenseList key={JSON.stringify(query)} query={query} />
    </AppShell>
  );
}
