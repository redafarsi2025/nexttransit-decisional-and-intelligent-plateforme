import { AppShell } from '../../../../components/app-shell';
import { AssetFuel } from '../../../../components/fleet/fuel';

export default async function Page({ params }: PageProps<'/[locale]/fuel/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="fuel">
      <AssetFuel id={id} />
    </AppShell>
  );
}
