import { AppShell } from '../../../../components/app-shell';
import { DecisionCaseDetail } from '../../../../components/fleet/decision-cases';

export default async function Page({ params }: PageProps<'/[locale]/decision-cases/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="decisions">
      <DecisionCaseDetail id={id} />
    </AppShell>
  );
}
