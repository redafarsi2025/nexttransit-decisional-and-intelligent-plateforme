/** P(|T| ≤ t) pour une loi de Student à `df` degrés de liberté, avec θ = atan(t / √df) (Abramowitz et Stegun, 26.7.3-4). */
function centralProbability(theta: number, df: number): number {
  const cosine = Math.cos(theta);
  const odd = df % 2 === 1;
  let term = odd ? cosine : 1;
  let sum = df === 1 ? 0 : term;
  for (let k = odd ? 3 : 2; k <= df - 2; k += 2) {
    term *= ((k - 1) / k) * cosine * cosine;
    sum += term;
  }
  return odd ? (2 / Math.PI) * (theta + Math.sin(theta) * sum) : Math.sin(theta) * sum;
}

/** Le nombre d'écarts types qui encadre la valeur vraie avec cette confiance ; il grandit quand les mesures manquent. */
export function studentQuantile(confidence: number, df: number): number {
  let low = 0;
  let high = Math.PI / 2;
  for (let step = 0; step < 60; step += 1) {
    const middle = (low + high) / 2;
    if (centralProbability(middle, df) < confidence) low = middle;
    else high = middle;
  }
  return Math.sqrt(df) * Math.tan(high);
}
