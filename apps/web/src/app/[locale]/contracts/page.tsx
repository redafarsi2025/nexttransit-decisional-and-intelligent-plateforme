import { AppShell } from '../../../components/app-shell';
import { ContractRegister } from '../../../components/fleet/contracts';

export default function Page() {
  return (
    <AppShell section="contracts">
      <ContractRegister />
    </AppShell>
  );
}
