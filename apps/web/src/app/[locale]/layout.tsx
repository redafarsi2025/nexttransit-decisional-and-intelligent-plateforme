import type { Metadata } from 'next';
import { hasLocale } from 'next-intl';
import { getTimeZone, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { connection } from 'next/server';
import { IntlClient } from '../../components/intl-client';
import { routing } from '../../i18n/routing';
import '../globals.css';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Home');
  return { title: t('title') };
}

export default async function LocaleLayout({ children, params }: LayoutProps<'/[locale]'>) {
  // Une page préparée d'avance n'aurait pas le code de la visite : le navigateur refuserait ses scripts (src/proxy.ts).
  await connection();
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  const [t, timeZone] = await Promise.all([getTranslations('Fallback'), getTimeZone()]);
  return (
    <html lang={locale} dir={locale === 'ar' ? 'rtl' : 'ltr'}>
      <body>
        {/* Les liens ont besoin de la langue ; les textes restent côté serveur. */}
        <IntlClient locale={locale} timeZone={timeZone} messages={null} fallback={t('missing')}>
          {children}
        </IntlClient>
      </body>
    </html>
  );
}
