import { AuthShell } from '../../../components/auth-shell';
import { AccountPanel } from '../../../components/account-panel';

export default function Page() {
  return (
    <AuthShell heading="account.title" signedIn>
      <AccountPanel />
    </AuthShell>
  );
}
