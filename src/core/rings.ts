// Rings and Kekulé structures.

// Neighbours of each of n atoms, with the bond's index.
function adjacency(n: number, edges: readonly (readonly [number, number])[]) {
  const adj: { to: number; k: number }[][] = Array.from({ length: n }, () => []);
  edges.forEach(([a, b], k) => { if (a < n && b < n) { adj[a].push({ to: b, k }); adj[b].push({ to: a, k }); } });
  return adj;
}

// Which bonds lie in a ring: a bond is in one when its ends stay joined without it (bridges are not). One pass of
// Tarjan's bridge finding.
export function findRingBonds(n: number, edges: readonly (readonly [number, number])[]): boolean[] {
  const adj = adjacency(n, edges), low = new Array<number>(n).fill(-1), seen = new Array<number>(n).fill(-1), out = edges.map(() => true);
  let time = 0;
  for (let s = 0; s < n; s++) {
    if (seen[s] >= 0) continue;
    // Iterative depth-first search: each frame is an atom, the bond it came by, and the next neighbour to look at.
    const stack: [number, number, number][] = [[s, -1, 0]];
    seen[s] = low[s] = time++;
    while (stack.length) {
      const top = stack[stack.length - 1], [v, via] = top;
      if (top[2] < adj[v].length) {
        const { to, k } = adj[v][top[2]++];
        if (k === via) continue;
        if (seen[to] < 0) { seen[to] = low[to] = time++; stack.push([to, k, 0]); }
        else low[v] = Math.min(low[v], seen[to]);
      } else {
        stack.pop();
        const up = stack[stack.length - 1];
        if (up) { low[up[0]] = Math.min(low[up[0]], low[v]); if (low[v] > seen[up[0]]) out[via] = false; }
      }
    }
  }
  return out;
}

// The smallest ring through each ring bond, each ring once, as its atoms in order round it. Found by the shortest
// path between the bond's ends that does not use it (a breadth-first search).
export function findRings(n: number, edges: readonly (readonly [number, number])[]): number[][] {
  const adj = adjacency(n, edges), inRing = findRingBonds(n, edges), found = new Map<string, number[]>();
  edges.forEach(([a, b], k) => {
    if (!inRing[k]) return;
    const from = new Map<number, number>([[a, -1]]), queue = [a];
    while (queue.length && !from.has(b)) {
      const v = queue.shift()!;
      for (const { to, k: e } of adj[v]) if (e !== k && inRing[e] && !from.has(to)) { from.set(to, v); queue.push(to); }
    }
    if (!from.has(b)) return;
    const ring: number[] = [];
    for (let v = b; v !== -1; v = from.get(v)!) ring.push(v);
    const key = [...ring].sort((x, y) => x - y).join(",");
    if (!found.has(key)) found.set(key, ring);
  });
  return [...found.values()];
}

// Double bonds for a delocalised system (aromatic bonds): a set of the edges in which each atom of `order` (the atoms
// that can take a double bond, best first) has at most one, as many as possible. A backtracking search over the atoms
// in that order, which stops at a perfect result or after a fixed number of steps with the best found. Returns, for
// each edge, whether it is double.
export function getKekuleBonds(edges: readonly (readonly [number, number])[], order: readonly number[]): boolean[] {
  const can = new Set(order), byAtom = new Map<number, number[]>();
  edges.forEach(([a, b], k) => { if (can.has(a) && can.has(b)) for (const v of [a, b]) byAtom.set(v, [...(byAtom.get(v) ?? []), k]); });
  const atoms = order.filter((v) => byAtom.has(v)), goal = Math.floor(atoms.length / 2);
  const taken = new Set<number>(), pick = edges.map(() => false);
  let best = pick.slice(), bestCount = -1, count = 0, steps = 0;
  const search = (i: number): boolean => {
    if (++steps > 20000) return true;
    if (count > bestCount) { bestCount = count; best = pick.slice(); if (count === goal) return true; }
    if (i >= atoms.length) return false;
    // Not enough atoms left to beat the best: stop this branch.
    if (count + Math.floor((atoms.length - i) / 2) <= bestCount) return false;
    const v = atoms[i];
    if (taken.has(v)) return search(i + 1);
    for (const k of byAtom.get(v)!) {
      const [a, b] = edges[k], w = a === v ? b : a;
      if (taken.has(w)) continue;
      taken.add(v); taken.add(w); pick[k] = true; count++;
      if (search(i + 1)) return true;
      taken.delete(v); taken.delete(w); pick[k] = false; count--;
    }
    return search(i + 1); // v stays single
  };
  search(0);
  return best;
}
