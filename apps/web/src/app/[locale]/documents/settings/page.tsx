import { AppShell } from '../../../../components/app-shell';
import { DocumentSettings } from '../../../../components/fleet/document-settings';

export default function Page() {
  return (
    <AppShell section="documents">
      <DocumentSettings />
    </AppShell>
  );
}
