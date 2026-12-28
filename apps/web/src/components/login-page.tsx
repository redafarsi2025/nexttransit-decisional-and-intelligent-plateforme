'use client';
import { useTranslations } from 'next-intl';
import { Link, useRouter } from '../i18n/navigation';
import { LoginForm } from './login-form';

export function LoginPage() {
  const t = useTranslations('Auth.login');
  const router = useRouter();
  return (
    <>
      <LoginForm
        onDone={() => {
          // Venu d'un code QR : l'équipement est après « # », il suit jusqu'à la saisie terrain.
          const toField = new URLSearchParams(window.location.search).get('next') === 'field';
          router.push(toField ? `/field${window.location.hash}` : '/account');
        }}
      />
      <p className="links">
        <Link href="/recovery">{t('forgot')}</Link>
        <Link href="/signup">{t('noAccount')}</Link>
      </p>
    </>
  );
}
