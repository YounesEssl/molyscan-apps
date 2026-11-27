import type { PrismaService } from '../prisma/prisma.service';

/** Exact catalogue identity: accents/separators fold, grade suffixes such as + stay. */
export function normalizePimProductName(value: string): string {
  return value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9+]+/g, ' ').replace(/\s*\+/g, '+').trim();
}

export class PimAvailability {
  private readonly active: Set<string>;
  private readonly activeProductNames: string[];
  private readonly inactive: Set<string>;
  private readonly activeReferences: Set<string>;
  private readonly inactiveReferences: Set<string>;

  constructor(rows: Array<{ name: string; active: boolean; references?: Array<{ code: string | null; active: boolean }> }>) {
    this.activeProductNames = [...new Set(rows.filter((row) => row.active).map((row) => row.name))];
    this.active = new Set(rows.filter((row) => row.active).map((row) => normalizePimProductName(row.name)));
    // Different element IDs may have the same name: an active homonym remains
    // available even when an older PIM record with that name was archived.
    this.inactive = new Set(rows.filter((row) => !row.active)
      .map((row) => normalizePimProductName(row.name)).filter((name) => name && !this.active.has(name)));
    const references = rows.flatMap((row) => (row.references ?? []).map((reference) => ({
      code: normalizePimProductName(reference.code ?? ''), active: row.active && reference.active,
    })));
    this.activeReferences = new Set(references.filter((reference) => reference.active && reference.code).map((reference) => reference.code));
    this.inactiveReferences = new Set(references.filter((reference) => !reference.active && reference.code
      && !this.activeReferences.has(reference.code)).map((reference) => reference.code));
  }

  isInactive(name?: string | null): boolean {
    return !!name && this.inactive.has(normalizePimProductName(name));
  }

  isInactiveReference(code?: string | null): boolean {
    return !!code && this.inactiveReferences.has(normalizePimProductName(code));
  }

  /** Resolve explicit active product designations, including compact forms such as LCH700. */
  findActiveNamesInText(text: string, limit = 6): string[] {
    const normalizedText = normalizePimProductName(text);
    const matches = this.activeProductNames.flatMap((name) => {
      const normalizedName = normalizePimProductName(name);
      if (normalizedName.replace(/[^a-z0-9]/g, '').length < 4) return [];
      const tokens = normalizedName.match(/[a-z0-9+]+/g) ?? [];
      const pattern = tokens.map((token) => token.replace(/\+/g, '\\+')).join('\\s*');
      const match = new RegExp(`(^|[^a-z0-9+])(${pattern})(?=$|[^a-z0-9+])`).exec(normalizedText);
      if (!match) return [];
      const start = match.index + match[1].length;
      return [{ name, start, end: start + match[2].length }];
    }).sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));

    const selected: typeof matches = [];
    for (const match of matches) {
      if (selected.some((existing) => match.start < existing.end && match.end > existing.start)) continue;
      selected.push(match);
      if (selected.length >= limit) break;
    }
    return selected.map((match) => match.name);
  }

  /**
   * Map a hand-typed product name (expert rules: "SOLESTER 530M", "PW30AL",
   * "3790") to the single active catalogue name it designates, or null when
   * it is unknown, inactive or ambiguous.
   */
  resolveActiveName(value?: string | null): string | null {
    if (!value || this.isInactive(value)) return null;
    const normalized = normalizePimProductName(value);
    const exact = this.activeProductNames.find((name) => normalizePimProductName(name) === normalized);
    if (exact) return exact;
    const compact = (name: string) => normalizePimProductName(name).replace(/[^a-z0-9+]/g, '');
    const target = compact(value);
    if (target.length < 4) return null;
    const sameCompact = this.activeProductNames.filter((name) => compact(name) === target);
    if (sameCompact.length) return sameCompact.length === 1 ? sameCompact[0] : null;
    // A bare grade number ("3790") designates "GRAISSE 3790" only when unique.
    if (!/^\d+$/.test(target)) return null;
    const suffixed = this.activeProductNames.filter((name) => new RegExp(`(^|\\s)${target}$`).test(normalizePimProductName(name)));
    return suffixed.length === 1 ? suffixed[0] : null;
  }

  sanitizeExpertNote<T extends { note?: string | null }>(expert: T): T {
    return expert.note && this.mentionsInactive(expert.note) ? { ...expert, note: null } : expert;
  }

  mentionsInactive(text: string): boolean {
    let normalized = ` ${normalizePimProductName(text)} `;
    // Mask individual active-name occurrences, longest first. A longer active
    // grade must not hide a separate mention of its archived base product.
    // A plain-text collision with a current product name or reference is
    // ambiguous: keep it. Explicit reference fields use isInactiveReference.
    for (const name of [...new Set([...this.active, ...this.activeReferences])].sort((a, b) => b.length - a.length)) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      normalized = normalized.replace(new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, 'g'), ' ');
    }
    return [...this.inactive, ...this.inactiveReferences].some((name) => normalized.includes(` ${name} `));
  }

  sanitizeHistory<T extends { role: string; text: string }>(history: T[]): T[] {
    return history.map((message) => message.role === 'assistant' && this.mentionsInactive(message.text)
      ? { ...message, text: '[Previous recommendation withdrawn: it mentioned a Molydal product or reference no longer active in the catalogue. Search the current active catalogue for a replacement.]' }
      : message);
  }
}

/** Read on every request so the next PIM activation immediately takes effect. */
export async function loadPimAvailability(prisma?: Pick<PrismaService, 'pimProduct'>): Promise<PimAvailability> {
  return new PimAvailability(prisma ? await prisma.pimProduct.findMany({
    select: { name: true, active: true, references: { select: { code: true, active: true } } },
  }) : []);
}

export const ACTIVE_CATALOGUE_RULE = 'Only currently active Molydal products and commercial references from the supplied catalogue may be recommended. Historical suggestions and expert mappings to inactive products are withdrawn; this is not an expert decision that no equivalent exists. A product may remain active while a former reference or packaging is discontinued: use only references and packaging listed in its current catalogue datasheet. Search the current active catalogue for a suitable replacement, and do not invent one.';

/** Catalogue food-grade flags of active products, keyed by normalized name; unknown names are absent. */
export async function loadFoodGrade(prisma: Pick<PrismaService, 'pimProduct'> | undefined, names: string[]): Promise<Map<string, boolean>> {
  if (!prisma || !names.length) return new Map();
  const rows = await prisma.pimProduct.findMany({ where: { active: true, name: { in: names } }, select: { name: true, foodGrade: true } });
  return new Map(rows.map((row) => [normalizePimProductName(row.name), row.foodGrade]));
}
