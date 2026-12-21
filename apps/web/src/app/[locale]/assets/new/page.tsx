import { AppShell } from '../../../../components/app-shell';
import { AssetForm } from '../../../../components/fleet/asset-form';

export default function Page() {
  return (
    <AppShell section="assets">
      <AssetForm />
    </AppShell>
  );
}
