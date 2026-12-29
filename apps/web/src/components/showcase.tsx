// Panneau de présentation des pages avant connexion : ce que fait la plateforme, pour qui, avec ou sans télématique.
// Aucun chiffre ni témoignage : seulement ce que le premier lot livre (document maître, « À lire en premier »).
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { Link } from '../i18n/navigation';
import { BrandMark, DialArt } from './brand';

const icons: Record<'assets' | 'maintenance' | 'decision', ReactNode> = {
  // Compteur : kilomètres et heures moteur
  assets: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M4 17a8 8 0 1 1 16 0" />
      <path d="M12 17l4-5" />
      <path d="M4 20h16" />
    </svg>
  ),
  // Calendrier coché : échéances et ordres de travail
  maintenance: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="4" y="5" width="16" height="15" rx="2" />
      <path d="M4 9h16M8 3v4M16 3v4" />
      <path d="M9 14.5l2 2 4-4" />
    </svg>
  ),
  // Écusson coché : décision tracée et prouvée
  decision: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" />
      <path d="M9 12l2 2 4-4" />
    </svg>
  ),
};

/** `href` : l'accueil de la personne une fois connectée, la page publique avant. */
export async function BrandLink({ className, href = '/' }: { className?: string; href?: string }) {
  const t = await getTranslations('Showcase');
  return (
    <Link href={href} className={className ? `brand ${className}` : 'brand'}>
      <BrandMark className="brand-mark" />
      <span className="brand-text">
        <span className="brand-name">{t('brand')}</span>
        <span className="brand-line">{t('productLine')}</span>
      </span>
    </Link>
  );
}

export async function Showcase() {
  const t = await getTranslations('Showcase');
  const pillars = ['assets', 'maintenance', 'decision'] as const;
  const sectors = ['transport', 'logistics', 'construction'] as const;
  return (
    <aside className="showcase" aria-labelledby="showcase-title">
      <DialArt className="showcase-dial" />
      <BrandLink />
      <div className="showcase-body">
        <p className="eyebrow">{t('eyebrow')}</p>
        <h2 id="showcase-title">{t('headline')}</h2>
        <p className="showcase-lead">{t('lead')}</p>
        <ul className="pillars" aria-label={t('pillarsLabel')}>
          {pillars.map((pillar) => (
            <li key={pillar} className="pillar">
              <span className="pillar-icon">{icons[pillar]}</span>
              <h3>{t(`pillars.${pillar}.title`)}</h3>
              <p>{t(`pillars.${pillar}.text`)}</p>
            </li>
          ))}
        </ul>
      </div>
      <div className="showcase-foot">
        <div className="sectors">
          <span className="sectors-label" id="showcase-sectors">
            {t('sectorsLabel')}
          </span>
          <ul aria-labelledby="showcase-sectors">
            {sectors.map((sector) => (
              <li key={sector} className="sector">
                {t(`sectors.${sector}`)}
              </li>
            ))}
          </ul>
        </div>
        <p className="telematics">{t('telematics')}</p>
      </div>
    </aside>
  );
}
