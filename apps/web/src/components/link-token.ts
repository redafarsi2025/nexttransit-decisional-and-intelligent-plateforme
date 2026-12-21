'use client';
import { useEffect, useState } from 'react';
import { tokenInLink } from '../lib/api';

/**
 * Le jeton du lien reçu par e-mail, lu après le premier rendu : le serveur ne le voit jamais.
 * `undefined` tant qu'il n'est pas lu, `null` sans jeton.
 */
export function useLinkToken(): string | null | undefined {
  const [token, setToken] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const read = () => {
      setToken(tokenInLink(window.location.hash));
    };
    read();
    window.addEventListener('hashchange', read);
    return () => {
      window.removeEventListener('hashchange', read);
    };
  }, []);
  return token;
}
