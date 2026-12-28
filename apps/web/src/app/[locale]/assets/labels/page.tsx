import { AppShell } from '../../../../components/app-shell';
import { AssetLabels } from '../../../../components/fleet/asset-labels';

export default function Page() {
  return (
    <AppShell section="assets">
      <AssetLabels />
    </AppShell>
  );
}
