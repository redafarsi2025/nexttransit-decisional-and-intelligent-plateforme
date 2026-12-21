// Marque NextTransit : un cadran d'échéance, pétrole et ambre (document maître, §31.6).
// Dessin provisoire : le logo définitif est à faire approuver (plan, mission D « Terrain et interface »).

/** Point du cadran à un angle donné, en degrés (0 = à droite, sens des aiguilles d'une montre). */
function point(cx: number, cy: number, r: number, degrees: number) {
  const angle = (degrees * Math.PI) / 180;
  return `${(cx + r * Math.cos(angle)).toFixed(3)} ${(cy + r * Math.sin(angle)).toFixed(3)}`;
}

/** Arc de cercle de « from » à « to », dans le sens des aiguilles d'une montre. */
function arc(cx: number, cy: number, r: number, from: number, to: number) {
  const large = to - from > 180 ? 1 : 0;
  return `M${point(cx, cy, r, from)} A${String(r)} ${String(r)} 0 ${String(large)} 1 ${point(cx, cy, r, to)}`;
}

export function BrandMark({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <rect width="40" height="40" rx="10" fill="#0E5560" />
      <rect x="0.5" y="0.5" width="39" height="39" rx="9.5" fill="none" stroke="#FFFFFF" strokeOpacity="0.16" />
      <path d={arc(20, 21.5, 11, 135, 330)} fill="none" stroke="#FFFFFF" strokeWidth="3" strokeLinecap="round" />
      <path d={arc(20, 21.5, 11, 352, 405)} fill="none" stroke="#F0A028" strokeWidth="3" strokeLinecap="round" />
      <path d={`M20 21.5 L${point(20, 21.5, 7.5, 300)}`} stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="20" cy="21.5" r="2.4" fill="#F0A028" />
    </svg>
  );
}

/** Grand cadran gradué, décor du panneau de présentation. */
export function DialArt({ className }: { className?: string }) {
  const ticks = Array.from({ length: 28 }, (_, index) => 135 + index * 10);
  return (
    <svg className={className} viewBox="0 0 400 400" aria-hidden="true" focusable="false">
      <circle cx="200" cy="200" r="190" fill="none" stroke="#FFFFFF" strokeOpacity="0.25" />
      <path d={arc(200, 200, 160, 135, 345)} fill="none" stroke="#5FB3BF" strokeWidth="10" strokeLinecap="round" />
      <path d={arc(200, 200, 160, 357, 405)} fill="none" stroke="#F0A028" strokeWidth="10" strokeLinecap="round" />
      {ticks.map((degrees) => (
        <path
          key={degrees}
          d={`M${point(200, 200, 128, degrees)} L${point(200, 200, degrees % 30 === 15 ? 112 : 120, degrees)}`}
          stroke="#FFFFFF"
          strokeOpacity="0.6"
          strokeWidth="2"
          strokeLinecap="round"
        />
      ))}
      <path d={`M200 200 L${point(200, 200, 100, 300)}`} stroke="#FFFFFF" strokeWidth="6" strokeLinecap="round" />
      <circle cx="200" cy="200" r="14" fill="#F0A028" />
    </svg>
  );
}
