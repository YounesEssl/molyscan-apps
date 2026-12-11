import { normalizeProductText } from './normalize';

/**
 * Matching of a competitor named in free text (a chat question, or the
 * brand + name read by the scan) against the expert equivalences curated in
 * the admin. The scan and the assistant must reach the same expert decision for
 * the same product, so both use these rules.
 */
export interface ExpertMatchEntry {
  competitorBrand: string;
  competitorName: string;
  molydalEquivalent: string;
  noEquivalent: boolean;
}

export function matchTokens(value: string | null | undefined): string {
  return normalizeProductText(value).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

const compact = (value: string | null | undefined) => matchTokens(value).replace(/ /g, '');

/**
 * Whether `value` is named in `text` as a whole run of words. Spacing may differ:
 * a dictated or retyped "Kluber Plex, B E. M, 41 132" names "Klüberplex
 * BEM 41-132". Word boundaries are kept, so "Product 680" never names "Product 68".
 */
export function mentions(text: string | null | undefined, value: string | null | undefined): boolean {
  const target = compact(value);
  if (!target) return false;
  const words = matchTokens(text).split(' ').filter(Boolean);
  for (let start = 0; start < words.length; start++) {
    let joined = '';
    for (let end = start; end < words.length && joined.length < target.length; end++) {
      joined += words[end];
      if (joined === target) return true;
    }
  }
  return false;
}

/** Entries whose competitor name is named in the text, narrowed to the named brand when there is one. */
export function expertCandidates<T extends ExpertMatchEntry>(text: string, all: T[]): { candidates: T[]; branded: T[] } {
  const candidates = all.filter((entry) => matchTokens(entry.competitorName).length >= 4 && mentions(text, entry.competitorName));
  return { candidates, branded: candidates.filter((entry) => mentions(text, entry.competitorBrand)) };
}

const sameBrand = (a: ExpertMatchEntry, b: ExpertMatchEntry) => {
  const x = compact(a.competitorBrand);
  const y = compact(b.competitorBrand);
  // "Klüber" and "KLUBER LUBRICATION" are the same manufacturer.
  return Boolean(x && y) && (x.startsWith(y) || y.startsWith(x));
};

const sameDecision = (a: ExpertMatchEntry, b: ExpertMatchEntry) =>
  a.noEquivalent === b.noEquivalent && (a.noEquivalent || compact(a.molydalEquivalent) === compact(b.molydalEquivalent));

/**
 * One decision from the entries named in the same text, or null when they
 * disagree. The most specific name wins ("MOLYKOTE D Paste" over "D Paste",
 * "CONDAT MILLENIUM 505/1" over "Condat Millenium"), and entries for one product
 * under two spellings of its brand count as one when they give the same answer.
 */
export function pickExpert<T extends ExpertMatchEntry>(matches: T[]): T | null {
  const specific = matches.filter((entry) => !matches.some((other) => other !== entry
    && compact(other.competitorName).length > compact(entry.competitorName).length
    && mentions(other.competitorName, entry.competitorName)));
  const [first] = specific;
  if (!first) return null;
  return specific.every((entry) => sameBrand(entry, first) && sameDecision(entry, first)) ? first : null;
}

/** The expert decision for a product read by the scan whose brand + name is not an exact key. */
export function matchScannedExpert<T extends ExpertMatchEntry>(brand: string, name: string, all: T[]): T | null {
  const { candidates, branded } = expertCandidates(`${brand} ${name}`, all);
  // Another manufacturer's product of the same name is not this decision.
  return pickExpert(matchTokens(brand) ? branded : candidates);
}
