import { AppShell } from '../../../../components/app-shell';
import { ThirdPartyDetail } from '../../../../components/fleet/third-parties';

export default async function Page({ params }: PageProps<'/[locale]/third-parties/[id]'>) {
  const { id } = await params;
  return (
    <AppShell section="contracts">
      <ThirdPartyDetail id={id} />
    </AppShell>
  );
}
