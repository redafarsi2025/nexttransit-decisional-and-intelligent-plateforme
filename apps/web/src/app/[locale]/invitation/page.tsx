import { AuthShell } from '../../../components/auth-shell';
import { InvitationFlow } from '../../../components/invitation-flow';

export default function Page() {
  return (
    <AuthShell heading="invitation.title">
      <InvitationFlow />
    </AuthShell>
  );
}
