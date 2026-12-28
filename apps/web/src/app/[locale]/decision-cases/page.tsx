import { AppShell } from '../../../components/app-shell';
import { DecisionCaseRegister } from '../../../components/fleet/decision-cases';

export default async function Page({ searchParams }: PageProps<'/[locale]/decision-cases'>) {
  const { show } = await searchParams;
  return (
    <AppShell section="decisions">
      <DecisionCaseRegister key={JSON.stringify(show)} asked={show} />
    </AppShell>
  );
}
