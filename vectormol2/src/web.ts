// Structure search on the web: a name (German or English), trade name, CAS number or InChIKey sent to PubChem's PUG REST
// service, which answers with 2D molfiles. Only the typed text goes, to a fixed address, and only when the user asks
// (Return). Answers are read as hostile: each has a size limit and a time limit, and molfiles go through the
// editor's own reader (mdl.ts).
const PUG = "https://pubchem.ncbi.nlm.nih.gov/rest/pug", COMPLETE = "https://pubchem.ncbi.nlm.nih.gov/rest/autocomplete/compound";
const MOST_HITS = 12, MOST_ANSWER = 4 * 1024 * 1024, WAIT_MS = 15000;
export type Hit = { cid: number; title: string; formula: string; molfile: string };

async function get(url: string): Promise<string | undefined> {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const r = await fetch(url, { signal: stop.signal, credentials: "omit", referrerPolicy: "no-referrer" });
    if (r.status === 404) return undefined; // PubChem's answer for "no such compound"
    if (!r.ok) throw new Error(`PubChem answered ${r.status}.`);
    const text = await r.text();
    if (text.length > MOST_ANSWER) throw new Error("PubChem's answer is too large.");
    return text;
  } finally {
    clearTimeout(timer);
  }
}
const INCHIKEY = /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/;

// The compounds PubChem has for the text, best first, each with its 2D molfile.
export async function search(term: string): Promise<Hit[]> {
  const t = term.trim().slice(0, 200);
  if (!t) return [];
  const ids = await get(INCHIKEY.test(t) ? `${PUG}/compound/inchikey/${t}/cids/JSON` : `${PUG}/compound/name/${encodeURIComponent(t)}/cids/JSON`);
  const cids = ids ? ((JSON.parse(ids)?.IdentifierList?.CID ?? []) as unknown[]).filter((n): n is number => Number.isInteger(n) && (n as number) > 0).slice(0, MOST_HITS) : [];
  if (!cids.length) return [];
  const [props, sdf] = await Promise.all([get(`${PUG}/compound/cid/${cids.join(",")}/property/Title,MolecularFormula/JSON`), get(`${PUG}/compound/cid/${cids.join(",")}/SDF?record_type=2d`)]);
  const info = new Map<number, { title: string; formula: string }>();
  for (const p of (props ? JSON.parse(props)?.PropertyTable?.Properties ?? [] : []) as { CID?: unknown; Title?: unknown; MolecularFormula?: unknown }[])
    if (typeof p.CID === "number") info.set(p.CID, { title: String(p.Title ?? "").slice(0, 120), formula: String(p.MolecularFormula ?? "").slice(0, 60) });
  // An SD file: each record's first line is its CID; the molfile ends at M  END.
  const records = (sdf ?? "").replace(/\r/g, "").split(/^\$\$\$\$\n?/m);
  const hits: Hit[] = [];
  for (const r of records) {
    const cid = parseInt(r.split("\n")[0], 10), end = r.indexOf("M  END");
    if (!Number.isInteger(cid) || end < 0) continue;
    hits.push({ cid, molfile: r.slice(0, end + 6) + "\n", title: info.get(cid)?.title || `CID ${cid}`, formula: info.get(cid)?.formula ?? "" });
  }
  return cids.flatMap((c) => hits.filter((h) => h.cid === c));
}

// Names PubChem knows that start like the text, for "Did you mean".
export async function suggest(term: string): Promise<string[]> {
  const t = term.trim().slice(0, 100);
  if (!t) return [];
  const a = await get(`${COMPLETE}/${encodeURIComponent(t)}/json?limit=8`);
  const list = a ? JSON.parse(a)?.dictionary_terms?.compound : undefined;
  return Array.isArray(list) ? list.filter((s): s is string => typeof s === "string").map((s) => s.slice(0, 120)) : [];
}
