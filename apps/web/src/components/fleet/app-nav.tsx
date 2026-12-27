'use client';
// Navigation du produit. Un lien n'autorise rien : chaque écran et l'API vérifient les droits.
import { useTranslations } from 'next-intl';
import { Link } from '../../i18n/navigation';

export type Section = 'alerts' | 'assets' | 'custody' | 'documents' | 'services' | 'inspections' | 'availability' | 'indicators' | 'downtime' | 'expenses' | 'fuel' | 'contracts' | 'decisions' | 'settings' | 'imports';

const links: { section: Section | 'account'; href: string }[] = [
  { section: 'alerts', href: '/alerts' },
  { section: 'assets', href: '/assets' },
  { section: 'custody', href: '/custody' },
  { section: 'documents', href: '/documents' },
  { section: 'services', href: '/preventive' },
  { section: 'inspections', href: '/inspections' },
  { section: 'availability', href: '/availability' },
  { section: 'indicators', href: '/indicators' },
  { section: 'downtime', href: '/downtime' },
  { section: 'expenses', href: '/expenses' },
  { section: 'fuel', href: '/fuel' },
  { section: 'contracts', href: '/contracts' },
  { section: 'decisions', href: '/decision-cases' },
  { section: 'imports', href: '/imports' },
  { section: 'settings', href: '/assets/settings' },
  { section: 'account', href: '/account' },
];

export function AppNav({ current }: { current: Section }) {
  const t = useTranslations('Fleet.nav');
  return (
    <nav className="app-nav" aria-label={t('label')}>
      <ul>
        {links.map(({ section, href }) => (
          <li key={section}>
            <Link href={href} aria-current={section === current ? 'page' : undefined}>
              {t(section)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
