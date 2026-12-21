import { AppShell } from '../../../components/app-shell';
import { AssetRegister } from '../../../components/fleet/asset-register';

export default function Page() {
  return (
    <AppShell section="assets">
      <AssetRegister />
    </AppShell>
  );
}
