// Valence: the hydrogens an atom carries, from its element, charge, bonds and unpaired electrons.

// Usual valences, smallest first. Hydrogens fill the smallest: an atom with more bonds (S in a sulfone, P in a
// phosphate) carries none.
const VALENCE: Record<string, number[]> = {
  H: [1], B: [3], C: [4], Si: [4], Ge: [4], N: [3], P: [3, 5], As: [3, 5], O: [2], S: [2, 4, 6], Se: [2, 4, 6], Te: [2, 4, 6],
  F: [1], Cl: [1], Br: [1], I: [1],
};
// The hydrogens an atom carries: its valence (shifted by its charge as the element's place in the table says) less
// its bond orders and unpaired electrons. 0 for elements without a usual valence (metals) and for anything odd.
export function getImplicitHydrogens(label: string, charge: number, used: number, radical = 0): number {
  const v = VALENCE[label];
  if (!v) return 0;
  const c = charge || 0;
  // Boron gains a bond as an anion (BH4−); carbon loses one either way (CH3+, CH3−); N, O, S, P and halogens gain one
  // as a cation (NH4+, H3O+) and lose one as an anion (NH2−, OH−).
  const shift = label === "B" ? -c : label === "C" || label === "Si" || label === "Ge" ? -Math.abs(c) : c;
  const unpaired = radical === 1 ? 1 : radical ? 2 : 0;
  const need = used + unpaired;
  const val = v[0] + shift;
  return Math.max(0, Math.round(val - need));
}
