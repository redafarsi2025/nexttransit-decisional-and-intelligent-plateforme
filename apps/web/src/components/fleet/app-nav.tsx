'use client';
// Navigation du produit. Un lien n'autorise rien : chaque écran et l'API vérifient les droits.
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Link } from '../../i18n/navigation';

export type Section = 'home' | 'field' | 'alerts' | 'assets' | 'map' | 'custody' | 'documents' | 'services' | 'workOrders' | 'inspections' | 'availability' | 'indicators' | 'downtime' | 'expenses' | 'fuel' | 'contracts' | 'decisions' | 'settings' | 'imports';

const links: { section: Section | 'account'; href: string }[] = [
  { section: 'home', href: '/home' },
  { section: 'field', href: '/field' },
  { section: 'alerts', href: '/alerts' },
  { section: 'assets', href: '/assets' },
  { section: 'map', href: '/map' },
  { section: 'custody', href: '/custody' },
  { section: 'documents', href: '/documents' },
  { section: 'services', href: '/preventive' },
  { section: 'workOrders', href: '/work-orders' },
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
  const views = useTranslations('Views');
  const [open, setOpen] = useState(false);
  return (
    <nav className="app-nav" aria-label={t('label')}>
      {/* Au téléphone, ces liens prenaient le quart de l'écran : ils s'ouvrent sur demande. */}
      <button type="button" className="secondary app-menu" aria-expanded={open} aria-controls="app-links" onClick={() => { setOpen(!open); }}>
        {views('menu')}
      </button>
      <ul id="app-links" className={open ? 'open' : undefined}>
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
