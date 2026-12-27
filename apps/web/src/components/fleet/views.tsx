'use client';
// Lire une page sans la faire défiler (docs/interface-pages-courtes.md) : des onglets pour ses sujets, de courtes pages
// pour ses listes. Un onglet caché reste en place : une saisie commencée n'est jamais perdue.
import { useTranslations } from 'next-intl';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { matches, pageOf, rowsPerPage } from '../../lib/short-list';

// ————— Onglets —————

interface Shown {
  prefix: string;
  current: string;
  show: (id: string) => void;
  setCount: (id: string, source: string, count: number) => void;
}
const Current = createContext<Shown | null>(null);
/** L'onglet ouvert est dans l'adresse : le bouton « retour » du navigateur et un lien envoyé le retrouvent. */
const parameter = 'view';

function asked(): string | null {
  return new URLSearchParams(window.location.search).get(parameter);
}

/** Une adresse de la même page, qui garde l'onglet ouvert. */
export function keepView(href: string): string {
  const view = asked();
  return view === null ? href : `${href}${href.includes('?') ? '&' : '?'}${parameter}=${encodeURIComponent(view)}`;
}

/** Ouvrir un autre onglet depuis un geste (« Signaler une anomalie » mène au formulaire). */
export function useShowView(): (id: string) => void {
  const shown = useContext(Current);
  return shown?.show ?? (() => undefined);
}

/**
 * `tabs` : les onglets de cette personne, dans l'ordre ; `false` pour celui qu'elle ne voit pas. `initial` : l'onglet
 * ouvert tant qu'elle n'en a choisi aucun, le premier sinon. Un seul `Views` par page.
 */
export function Views({ label, tabs, initial, children }: { label: string; tabs: (false | { id: string; label: string })[]; initial?: string | undefined; children: ReactNode }) {
  const t = useTranslations('Views');
  const prefix = useId();
  const bar = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState(asked);
  const [counts, setCounts] = useState<Partial<Record<string, Partial<Record<string, number>>>>>({});
  const offered = tabs.filter((one) => one !== false);
  const current = (offered.find(({ id }) => id === chosen) ?? offered.find(({ id }) => id === initial) ?? offered[0])?.id ?? '';
  const show = useCallback((id: string) => {
    setChosen(id);
    const address = new URL(window.location.href);
    address.searchParams.set(parameter, id);
    window.history.replaceState(null, '', address);
    // Au milieu d'une longue section, la suivante commence par son début.
    if (bar.current && bar.current.getBoundingClientRect().top <= 0) bar.current.parentElement?.scrollIntoView();
  }, []);
  const setCount = useCallback((id: string, source: string, count: number) => {
    setCounts((known) => ((known[id]?.[source] ?? 0) === count ? known : { ...known, [id]: { ...known[id], [source]: count } }));
  }, []);
  const shown = useMemo(() => ({ prefix, current, show, setCount }), [prefix, current, show, setCount]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const at = offered.findIndex(({ id }) => id === current);
    // En arabe, l'onglet suivant est à gauche.
    const ahead = getComputedStyle(event.currentTarget).direction === 'rtl' ? -1 : 1;
    const next = { Home: 0, End: -1, ArrowRight: at + ahead, ArrowLeft: at - ahead }[event.key];
    const target = next === undefined ? undefined : offered.at(next % offered.length);
    if (!target) return;
    event.preventDefault();
    show(target.id);
    document.getElementById(`${prefix}-tab-${target.id}`)?.focus();
  };
  return (
    <Current value={shown}>
      <div className="stack views">
        <div className="tabs" role="tablist" aria-label={label} hidden={offered.length < 2} ref={bar} onKeyDown={onKeyDown}>
          {offered.map(({ id, label: name }) => {
            const count = Object.values(counts[id] ?? {}).reduce<number>((sum, one) => sum + (one ?? 0), 0);
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`${prefix}-tab-${id}`}
                aria-controls={`${prefix}-view-${id}`}
                aria-selected={id === current}
                tabIndex={id === current ? 0 : -1}
                onClick={() => { show(id); }}
              >
                {name}
                {count > 0 && (
                  <span className="tab-count">
                    {count}
                    <span className="visually-hidden"> {t('toHandle')}</span>
                  </span>
                )}
              </button>
            );
          })}
        </div>
        {children}
      </div>
    </Current>
  );
}

/** Ce qui attend un geste dans l'onglet `id`, quand la carte qui le sait charge ses propres données. */
export function useToHandle(id: string, count: number) {
  const source = useId();
  const setCount = useContext(Current)?.setCount;
  useEffect(() => {
    setCount?.(id, source, count);
    return () => { setCount?.(id, source, 0); };
  }, [setCount, id, source, count]);
}

/** Le contenu d'un onglet. `count` : ce qui attend un geste ici, écrit sur l'onglet même fermé. */
export function View({ id, count = 0, children }: { id: string; count?: number; children: ReactNode }) {
  const shown = useContext(Current);
  useToHandle(id, count);
  if (!shown) return children;
  return (
    <div className="stack" role="tabpanel" id={`${shown.prefix}-view-${id}`} aria-labelledby={`${shown.prefix}-tab-${id}`} hidden={shown.current !== id}>
      {children}
    </div>
  );
}

// ————— Listes courtes —————

/** La suite d'une liste que l'API rend par grandes parts. */
type Rest =
  /** Les lignes suivantes s'ajoutent à celles reçues. */
  | { more: boolean; onMore: () => void }
  /** Chaque part remplace la précédente. */
  | { part: number; parts?: number; more: boolean; onPart: (part: number) => void };

export function ShortList<T>({
  items,
  text,
  tall = false,
  rest,
  cut = false,
  children,
}: {
  items: readonly T[];
  /** Ce que la recherche lit dans une ligne ; sans lui, pas de recherche. */
  text?: (item: T) => (string | null)[];
  /** Chaque ligne est haute : moins de lignes par page. */
  tall?: boolean;
  rest?: Rest;
  /** L'API a coupé la liste et n'en rend pas la suite : la recherche ne lit que ce qui est reçu. */
  cut?: boolean;
  children: (shown: readonly T[]) => ReactNode;
}) {
  const t = useTranslations('Views');
  const field = useId();
  const [search, setSearch] = useState('');
  const [at, setAt] = useState(0);
  const [whole, setWhole] = useState(false);
  const perPage = rowsPerPage[tall ? 'tall' : 'simple'];
  const searching = text !== undefined && search.trim() !== '';
  const found = searching ? items.filter((item) => matches(text(item), search.trim())) : items;
  const long = pageOf(items.length, perPage, 0).pages > 1;
  const { page, pages, from, to } = pageOf(found.length, perPage, at);
  const more = rest?.more ?? false;
  const part = rest !== undefined && 'part' in rest ? rest.part : 1;
  const parts = rest !== undefined && 'part' in rest ? rest.parts : undefined;
  /** Il existe des lignes que cette page n'a pas reçues : la recherche et les nombres le disent. */
  const partial = more || cut || part > 1;
  const status = () => {
    const seen = { from: whole ? 1 : from + 1, to: whole ? found.length : to, count: found.length };
    if (searching && partial) return t('foundReceived', { ...seen, received: items.length });
    if (whole) return t(more || cut ? 'allReceived' : 'allLines', { count: found.length });
    return t(more || cut ? 'linesMore' : 'lines', seen);
  };
  const next = () => {
    if (!whole && page + 1 < pages) setAt(page + 1);
    else if (rest !== undefined && 'part' in rest) {
      setAt(0);
      rest.onPart(rest.part + 1);
    } else if (rest !== undefined) {
      setAt(page + 1);
      rest.onMore();
    }
  };
  const previous = () => {
    if (!whole && page > 0) setAt(page - 1);
    else if (rest !== undefined && 'part' in rest) {
      setAt(Number.MAX_SAFE_INTEGER);
      rest.onPart(rest.part - 1);
    }
  };
  return (
    <>
      {text && (long || searching) && (
        <div className="field list-search">
          <label htmlFor={field}>{partial ? t('searchReceived', { count: items.length }) : t('search')}</label>
          <input
            id={field}
            type="search"
            dir="auto"
            autoComplete="off"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setAt(0);
            }}
          />
        </div>
      )}
      {found.length === 0 && items.length > 0 ? (
        <p className="muted" role="status">
          {partial ? t('noMatchReceived', { count: items.length }) : t('noMatch')}
        </p>
      ) : (
        children(whole ? found : found.slice(from, to))
      )}
      {(long || more || part > 1) && found.length > 0 && (
        <div className="pager">
          <p className="hint" role="status">
            {status()}
            {rest !== undefined && 'part' in rest && (more || part > 1) && <> · {parts === undefined ? t('part', { part }) : t('partOf', { part, parts })}</>}
          </p>
          <div className="filters">
            <button type="button" className="secondary" disabled={(whole || page === 0) && part <= 1} onClick={previous}>
              {t('previous')}
            </button>
            <button type="button" className="secondary" disabled={(whole || page + 1 >= pages) && !more} onClick={next}>
              {t('next')}
            </button>
            {(whole || pages > 1) && (
              <button type="button" className="link" onClick={() => { setWhole(!whole); }}>
                {whole ? t('short', { count: perPage }) : t(partial ? 'wholeReceived' : 'whole', { count: found.length })}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
