'use client';
// QR code dessiné en SVG dans la page : ni image distante, ni service tiers ne voient le texte qu'il porte.
import { useMemo } from 'react';
import { drawQr } from '../lib/qr';

export function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => drawQr(value), [value]);
  const side = String(size);
  return (
    <svg
      className="qr"
      role="img"
      aria-label={label}
      viewBox={`0 0 ${side} ${side}`}
      shapeRendering="crispEdges"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Toujours sombre sur clair, quel que soit le thème : les lecteurs de QR code l'attendent. */}
      <rect width={size} height={size} fill="#ffffff" />
      <path d={path} fill="#000000" />
    </svg>
  );
}
