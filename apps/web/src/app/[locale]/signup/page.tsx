import { AuthShell } from '../../../components/auth-shell';
import { SignupFlow } from '../../../components/signup-flow';

export default function Page() {
  return (
    <AuthShell heading="signup.title">
      <SignupFlow />
    </AuthShell>
  );
}
