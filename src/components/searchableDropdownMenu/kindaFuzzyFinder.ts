export default function kindaFuzzyFinder(str: string, toFind: string) {
  const query = toFind.toLowerCase();
  return kindaFuzzyFinderImpl(str.toLowerCase(), query, query.length, new Map());
}

type Match = {found: number[], score: number};

function kindaFuzzyFinderImpl(str: string, toFind: string, fm: number, cache: Map<number, Match>): Match {
  let bestIndicies: number[] = [], bestScore = 0;

  const n = str.length;
  const m = toFind.length;
  // Paths with the same two suffix lengths repeat the same search. Trying them all
  // separately takes half a second for a single "Chinese (Simplified)".
  const key = n * (fm + 1) + m;
  const cached = cache.get(key);
  if(cached) return cached;

  for(let j = 0; j < m; j++) {
    for(let i = 0; i < n; i++) {
      if(str[i] !== toFind[j]) continue;

      const {found} = kindaFuzzyFinderImpl(str.slice(i + 1), toFind.slice(j + 1), fm, cache);
      const newIndicies = [i, ...found.map(fi => fi + i + 1)];

      const s = score(str, toFind, newIndicies, fm, true) - punishments.missing(fm) * j;
      if(s > bestScore) {
        bestScore = s;
        bestIndicies = newIndicies;
      }
    }
  }

  const result = {found: bestIndicies, score: score(str, toFind, bestIndicies, fm, true)};
  cache.set(key, result);
  return result;
}

const punishments = {
  missing: (length: number) => 1 / length,
  gap: (length: number, gap: number) => 0.25 / length * gap
};

function score(str: string, toFind: string, indicies: number[], fm: number, punishLastMissing: boolean) {
  const n = str.length, m = toFind.length, k = indicies.length;
  if(!k) return 0;

  let result = 1;

  let fi = 0, prevsi = -1;
  for(let i = 0; i < k && fi < m; i++) {
    const si = indicies[i];
    if(!(si < n)) break;

    while(str[si] !== toFind[fi] && fi < m) {
      fi++;
      result -= punishments.missing(fm);
    }
    fi++;

    if(prevsi != -1 && si - prevsi > 1) {
      result -= punishments.gap(m, si - prevsi - 1);
    }

    prevsi = si;
  }

  if(punishLastMissing) result -= (fm - fi) * punishments.missing(fm);

  return result;
}
