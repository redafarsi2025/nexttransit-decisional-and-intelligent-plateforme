import { AuthShell } from '../../../components/auth-shell';
import { LoginPage } from '../../../components/login-page';

export default function Page() {
  return (
    <AuthShell heading="login.title" intro="loginIntro">
      <LoginPage />
    </AuthShell>
  );
}
