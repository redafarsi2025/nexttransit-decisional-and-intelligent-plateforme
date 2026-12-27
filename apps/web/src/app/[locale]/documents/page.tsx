import { AppShell } from '../../../components/app-shell';
import { DocumentsOverview } from '../../../components/fleet/documents';

export default function Page() {
  return (
    <AppShell section="documents">
      <DocumentsOverview />
    </AppShell>
  );
}
