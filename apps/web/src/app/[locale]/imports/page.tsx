import { AppShell } from '../../../components/app-shell';
import { ImportCenter } from '../../../components/fleet/import-center';

export default function Page() {
  return (
    <AppShell section="imports">
      <ImportCenter />
    </AppShell>
  );
}
