'use client';
// Une liste lue page après page : chaque page suit la dernière ligne de la précédente (`after`).
import type { ContractsResponse, ThirdPartiesResponse } from '@nexttransit/contracts';
import { useCallback, useEffect, useState } from 'react';
import { get, type Answer } from '../../lib/api';

interface Lists {
  contracts: ContractsResponse['items'][number];
  'third-parties': ThirdPartiesResponse['items'][number];
}

/** `query` : les critères de la liste ; `null` : pas encore. */
export function usePages<K extends keyof Lists>(list: K, query: Record<string, string> | null) {
  const path = query === null ? null : `/${list}?${new URLSearchParams(query).toString()}`;
  const [state, setState] = useState<{ path: string; rows: Lists[K][]; truncated: boolean } | null>(null);
  const [refusal, setRefusal] = useState<Answer<unknown> | null>(null);
  const load = useCallback(
    async (after: string | null) => {
      if (path === null) return;
      const page = after === null ? path : `${path}&after=${after}`;
      const answer = await get<{ items: Lists[K][]; truncated: boolean }>(page);
      setRefusal(answer.ok ? null : answer);
      if (!answer.ok) return;
      const { items, truncated } = answer.data;
      setState((current) => ({
        path,
        rows: after === null || current?.path !== path ? items : [...current.rows, ...items],
        truncated,
      }));
    },
    [path],
  );
  useEffect(() => {
    void load(null);
  }, [load]);
  // Un autre choix demandé : l'ancienne réponse ne s'affiche pas sous le nouveau.
  const shown = state?.path === path ? state : null;
  return {
    /** `null` tant que rien n'est arrivé. */
    rows: shown?.rows ?? null,
    truncated: shown?.truncated ?? false,
    refusal,
    next: () => {
      void load(shown?.rows.at(-1)?.id ?? null);
    },
  };
}
