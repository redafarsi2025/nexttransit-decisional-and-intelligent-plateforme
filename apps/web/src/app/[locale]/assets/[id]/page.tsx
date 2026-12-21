import { AppShell } from '../../../../components/app-shell';
import { AssetDetail } from '../../../../components/fleet/asset-detail';

export default async function Page({ params }: PageProps<'/[locale]/assets/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="assets">
      <AssetDetail id={id} />
    </AppShell>
  );
}
