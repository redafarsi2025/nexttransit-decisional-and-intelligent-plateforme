import { AppShell } from '../../../../components/app-shell';
import { ImportBatch } from '../../../../components/fleet/import-batch';

export default async function Page({ params }: PageProps<'/[locale]/imports/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="imports">
      <ImportBatch id={id} />
    </AppShell>
  );
}
