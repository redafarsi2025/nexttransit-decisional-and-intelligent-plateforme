import { AppShell } from '../../../../components/app-shell';
import { ContractForm } from '../../../../components/fleet/contracts';

export default async function Page({ searchParams }: PageProps<'/[locale]/contracts/new'>) {
  // Le code d'une dépense sans fiche, repris tel quel dans le champ.
  const { code } = await searchParams;
  return (
    <AppShell section="contracts">
      <ContractForm code={typeof code === 'string' ? code : ''} />
    </AppShell>
  );
}
