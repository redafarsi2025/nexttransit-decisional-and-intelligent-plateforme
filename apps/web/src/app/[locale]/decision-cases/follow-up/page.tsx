import { AppShell } from '../../../../components/app-shell';
import { FollowUpRegister } from '../../../../components/fleet/decision-follow-up';

export default async function Page({ searchParams }: PageProps<'/[locale]/decision-cases/follow-up'>) {
  const { show } = await searchParams;
  return (
    <AppShell section="decisions">
      <FollowUpRegister key={JSON.stringify(show)} asked={show} />
    </AppShell>
  );
}
