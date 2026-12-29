import { AppShell } from '../../../components/app-shell';
import { Home } from '../../../components/fleet/home';

export default function Page() {
  return (
    <AppShell section="home">
      <Home />
    </AppShell>
  );
}
