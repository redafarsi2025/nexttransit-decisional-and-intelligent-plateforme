import { AppShell } from '../../../components/app-shell';
import { SiteMap } from '../../../components/fleet/site-map';

export default function Page() {
  return (
    <AppShell section="map">
      <SiteMap />
    </AppShell>
  );
}
