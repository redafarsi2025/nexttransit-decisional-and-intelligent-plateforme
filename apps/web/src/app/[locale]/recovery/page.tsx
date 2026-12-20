import { AuthShell } from '../../../components/auth-shell';
import { RecoveryFlow } from '../../../components/recovery-flow';

export default function Page() {
  return (
    <AuthShell heading="recovery.title">
      <RecoveryFlow />
    </AuthShell>
  );
}
