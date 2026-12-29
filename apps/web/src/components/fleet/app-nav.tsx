'use client';
// Navigation groupée par décision. Le menu suit les permissions effectives, jamais le nom du rôle.
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { MeResponse } from '@nexttransit/contracts';
import { get } from '../../lib/api';
import { Link, usePathname } from '../../i18n/navigation';
import { visibleNavigation, type Section } from '../../lib/decision-navigation';

export type { Section } from '../../lib/decision-navigation';

type VisibleGroups = ReturnType<typeof visibleNavigation>;
type GroupId = VisibleGroups[number]['id'];

function hrefIsCurrent(href: string, pathname: string, queryString: string, groups: VisibleGroups): boolean {
  const [targetPath, targetQuery = ''] = href.split('?');
  if (pathname !== targetPath) return false;
  if (targetQuery === '') {
    // A query-specific child (for example the defect triage view) takes precedence over its parent route.
    const actual = new URLSearchParams(queryString);
    const queryChildIsCurrent = groups.some((group) => group.items.some((item) => {
      const [itemPath, itemQuery = ''] = item.href.split('?');
      if (itemPath !== targetPath || itemQuery === '') return false;
      let matches = true;
      new URLSearchParams(itemQuery).forEach((value, key) => {
        if (actual.get(key) !== value) matches = false;
      });
      return matches;
    }));
    return !queryChildIsCurrent;
  }
  const actual = new URLSearchParams(queryString);
  let matches = true;
  new URLSearchParams(targetQuery).forEach((value, key) => {
    if (actual.get(key) !== value) matches = false;
  });
  return matches;
}

function GroupIcon({ name }: { name: GroupId }) {
  const common = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg aria-hidden="true" focusable="false" viewBox="0 0 24 24" {...common}>
      {name === 'pilotage' && <><path d="M4 18a8 8 0 1 1 16 0" /><path d="m12 14 4-5" /><path d="M8 18h8" /></>}
      {name === 'signals' && <><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18s-3 0-3-9" /><path d="M10 21h4" /></>}
      {name === 'decisions' && <><path d="M12 3v7" /><path d="m12 10-6 6" /><path d="m12 10 6 6" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" /></>}
      {name === 'actions' && <><rect x="4" y="3.5" width="16" height="17" rx="2" /><path d="m8 12 2.5 2.5L16 9" /></>}
      {name === 'results' && <><path d="M4 20V11" /><path d="M10 20V5" /><path d="M16 20v-8" /><path d="M22 20H2" /></>}
      {name === 'registry' && <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 0 4 22z" /><path d="M4 5.5V22" /><path d="M8 7h8M8 11h8" /></>}
      {name === 'data' && <><path d="M4 6h16M4 12h16M4 18h16" /><circle cx="9" cy="6" r="2" fill="var(--surface)" /><circle cx="15" cy="12" r="2" fill="var(--surface)" /><circle cx="7" cy="18" r="2" fill="var(--surface)" /></>}
    </svg>
  );
}

export function AppNav({ current }: { current: Section }) {
  const t = useTranslations('Fleet.nav');
  const views = useTranslations('Views');
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const [identity, setIdentity] = useState<{ displayName: string; permissions: string[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expanded, setExpanded] = useState<GroupId | null>(null);

  useEffect(() => {
    let mounted = true;
    void get<MeResponse>('/me')
      .then((answer) => {
        if (!mounted) return;
        if (!answer.ok || answer.data.active === null) {
          setUnavailable(true);
          setLoading(false);
          return;
        }
        setIdentity({ displayName: answer.data.displayName, permissions: answer.data.active.permissions });
        setLoading(false);
      })
      .catch(() => {
        if (!mounted) return;
        setUnavailable(true);
        setLoading(false);
      });
    return () => { mounted = false; };
  }, []);

  const groups = useMemo(() => identity ? visibleNavigation(identity.permissions) : [], [identity]);

  useEffect(() => {
    const selected = groups.find((group) => group.items.slice(1).some((item) => hrefIsCurrent(item.href, pathname, queryString, groups)));
    setExpanded(selected?.id ?? null);
  }, [groups, pathname, queryString]);

  const knownRoute = groups.some((group) => group.items.some((item) => hrefIsCurrent(item.href, pathname, queryString, groups)));
  const closeMenu = () => {
    setExpanded(null);
    setMobileOpen(false);
  };

  return (
    <nav className="app-nav decision-nav" aria-label={t('label')} aria-busy={loading}>
      <button
        type="button"
        className="secondary app-menu"
        aria-expanded={mobileOpen}
        aria-controls="decision-nav-groups"
        onClick={() => { setMobileOpen((open) => !open); }}
      >
        {views('menu')}
      </button>
      {loading && <span className="decision-nav__state" role="status">{t('loadingNav')}</span>}
      {unavailable && <span className="decision-nav__state" role="status">{t('navUnavailable')}</span>}
      {!loading && !unavailable && (
        <ul id="decision-nav-groups" className={`decision-nav__groups ${mobileOpen ? 'open is-open' : ''}`}>
          {groups.map((group) => {
            const first = group.items.at(0);
            if (!first) return null;
            const children = group.items.slice(1);
            const active = knownRoute ? group.items.some((item) => hrefIsCurrent(item.href, pathname, queryString, groups)) : group.items.some((item) => item.section === current);
            const isExpanded = expanded === group.id;
            return (
              <li key={group.id} className={`decision-nav__group ${active ? 'is-active' : ''} ${isExpanded ? 'is-expanded' : ''}`}>
                <div className="decision-nav__primary-row">
                  <Link
                    className="decision-nav__primary"
                    href={group.href as never}
                    aria-current={hrefIsCurrent(first.href, pathname, queryString, groups) || (!knownRoute && first.section === current) ? 'page' : undefined}
                    onClick={closeMenu}
                  >
                    <GroupIcon name={group.id} />
                    <span>{t(group.label)}</span>
                  </Link>
                  {children.length > 0 && (
                    <button
                      type="button"
                      className="decision-nav__expand"
                      aria-label={t('openGroup', { group: t(group.label) })}
                      aria-expanded={isExpanded}
                      aria-controls={`decision-nav-${group.id}`}
                      onClick={() => { setExpanded(isExpanded ? null : group.id); }}
                    >
                      <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="m4 6 4 4 4-4" />
                      </svg>
                    </button>
                  )}
                </div>
                {children.length > 0 && (
                  <ul id={`decision-nav-${group.id}`} className={`decision-nav__submenu ${isExpanded ? 'open' : ''}`} hidden={!isExpanded}>
                    {children.map((item) => (
                      <li key={item.id}>
                        <Link href={item.href as never} aria-current={hrefIsCurrent(item.href, pathname, queryString, groups) ? 'page' : undefined} onClick={closeMenu}>
                          {t(item.label)}
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {identity && (
        <Link
          href="/account"
          className="decision-nav__account"
          aria-label={`${t('account')}: ${identity.displayName}`}
          aria-current={current === 'account' ? 'page' : undefined}
          onClick={closeMenu}
        >
          <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
            <circle cx="10" cy="6.5" r="3" />
            <path d="M3.5 17a6.5 6.5 0 0 1 13 0" />
          </svg>
          <bdi dir="auto">{identity.displayName}</bdi>
        </Link>
      )}
    </nav>
  );
}
