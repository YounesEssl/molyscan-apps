import { normalizeProductText } from './normalize';

export type ScanLanguage = 'fr' | 'en';

export function scanLanguage(language?: string): ScanLanguage {
  return language?.toLowerCase().split(/[-_]/)[0] === 'en' ? 'en' : 'fr';
}

/** Business exclusion by PRIMARY FUNCTION, never by silicone chemistry alone. */
export function isAdhesiveOrSealant(product: {
  name?: string | null; type?: string | null; category?: string | null;
}): boolean {
  // Removing adhesive/sealant is a cleaning function, not a bonding/sealing
  // product. Keep these cleaners eligible even if Vision uses a broad category.
  const type = normalizeProductText(product.type);
  if (/\b(?:(?:adhesive|glue|sealant)\s+(?:residue\s+)?(?:remover|cleaner)|(?:remover|cleaner|solvent)\s+for\s+(?:adhesives?|glues?|sealants?)|(?:nettoyant|decapant|dissolvant)\s+(?:(?:pour|de|des|les)\s+)*(?:colles?|mastics?|adhesifs?))\b/.test(type)) return false;
  const text = normalizeProductText(`${product.name ?? ''} ${product.type ?? ''}`)
    .replace(/\b(?:anti\s*adhesive|non\s*adhesive|anti\s*adhesif\w*|antiadherent\w*)\b/g, '')
    .replace(/\badhesive\s+(?=(?:chain\s+)?(?:lubricant|grease|oil|spray)\b)/g, '')
    // French order: "graisse adhésive" is a tacky grease, not a glue.
    .replace(/\b((?:graisses?|huiles?|lubrifiants?)(?:\s+\w+)?)\s+adhesi\w*/g, '$1');
  if (/\b(?:colles?|mastics?|glues?|sealants?|adhesives?|klebstoff\w*|[a-z]*dichtstoff\w*|adhesivos?|sellador(?:es)?|frein\s*filets?|thread\s*lock(?:er|ing)?|gasket\s*maker|sealing\s*compound|joint(?:ing)?\s*compound|pates?\s+(?:a|d)\s*joints?)\b/.test(text)) return true;
  // Vision's category is a guess: it files silicone greases and compounds
  // (Molykote 111) as "sealant". When the label itself names a lubricant form,
  // trust the label; Molydal sells silicone greases, never silicone sealants.
  // A bare "paste" or "compound" stays ambiguous; next to "silicone" it is a
  // lubricating compound (a silicone sealant would say "sealant").
  if (/\b(?:greases?|graisses?|\w*fett|lubricants?|lubrifiants?|oils?|huiles?|silicone\s+(?:compounds?|pastes?|pates?)|(?:compounds?|pastes?|pates?)\s+(?:au\s+|de\s+)?silicone)\b/.test(text)) return false;
  return ['adhesive', 'sealant', 'glue'].includes(product.category ?? '');
}

export function outOfRangeMessage(language: string = 'fr'): string {
  return scanLanguage(language) === 'en'
    ? 'This product is not available in the Molydal range.'
    : 'Produit qui n’existe pas dans la gamme Molydal.';
}

export function isOutOfRangeMessage(text?: string | null): boolean {
  return text === outOfRangeMessage('fr') || text === outOfRangeMessage('en');
}

export const ADHESIVE_SEALANT_RULE = 'Adhesives, glues, threadlocking adhesives, sealants and mastics are outside the Molydal range. Never propose any Molydal equivalent, closest match or compatibility percentage for them. A silicone sealant is not silicone grease or silicone lubricant. This exclusion overrides old scan guesses and positive mappings for these families. Factual technical explanations or comparisons remain allowed, but never endorse a substitution.';

export const MOLYDAL_RANGE_RULE = 'The Molydal range is not limited to lubricants: it also includes industrial degreasers and cleaners (the KL and KLW ranges, e.g. KL 111, KL 80 NF, KL 50 AL, KLW 10, STARNET+), electrical contact cleaners, leak detectors, welding anti-spatter and release agents. Degreasers and cleaners are IN the Molydal range: never say they are outside it, and look for their equivalent among these products like for any lubricant. "KL" designates these Molydal degreasers, not a competitor brand.';

const CLEANING_CATEGORIES = new Set(['degreaser_cleaner', 'contact_cleaner_electrical', 'brake_parts_cleaner', 'leak_detector']);

/** A food-grade lubricant can only be replaced by an H1 product (cleaners use A1/K1 instead). */
export function requiresFoodGradeLubricant(product: {
  category?: string | null; certifications?: string[] | null; applicationContext?: string[] | null;
}): boolean {
  if (CLEANING_CATEGORIES.has(product.category ?? '')) return false;
  return Boolean(product.certifications?.includes('NSF_H1') || product.applicationContext?.includes('food_contact'));
}
