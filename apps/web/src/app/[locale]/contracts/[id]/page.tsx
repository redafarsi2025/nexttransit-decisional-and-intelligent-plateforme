import { AppShell } from '../../../../components/app-shell';
import { ContractDetail } from '../../../../components/fleet/contracts';

export default async function Page({ params }: PageProps<'/[locale]/contracts/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="contracts">
      <ContractDetail id={id} />
    </AppShell>
  );
}
