import { useTranslations } from 'next-intl';
import { Link } from '../../i18n/navigation';
import { routing } from '../../i18n/routing';

export default function HomePage() {
  const t = useTranslations('Home');
  return (
    <main>
      <h1>{t('title')}</h1>
      <p className="links">
        <Link href="/login">{t('login')}</Link>
        <Link href="/signup">{t('signup')}</Link>
      </p>
      <nav aria-label={t('languages')}>
        <ul>
          {routing.locales.map((locale) => (
            <li key={locale}>
              <Link href="/" locale={locale} lang={locale} hrefLang={locale}>
                {new Intl.DisplayNames([locale], { type: 'language' }).of(locale)}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  );
}
