import { matchScannedExpert, mentions, pickExpert, expertCandidates } from './expert-match';

const entry = (competitorBrand: string, competitorName: string, molydalEquivalent: string, noEquivalent = false) =>
  ({ competitorBrand, competitorName, molydalEquivalent, noEquivalent });

// Production expert rows behind scan/assistant disagreements (December 2026).
const experts = [
  entry('Klüber', 'ISOFLEX NBU 15', 'LCH 700'),
  entry('KLUBER LUBRICATION', 'ISOFLEX NBU 15', 'LCH 700'),
  entry('Molykote', 'MOLYKOTE D Paste', 'PW 30 AL'),
  entry('Molykote', 'D Paste', '', true),
  entry('Klüber', 'Klüberplex BEM 41-132', 'LCH 700'),
  entry('Condat', 'Condat Millenium', 'SCA 200'),
  entry('Brand', 'Product 68', 'AGL 65 AL'),
  entry('Other', 'Product 68', 'HR 100 AL'),
];

describe('expert equivalence matching shared by the scan and the assistant', () => {
  test('keeps word boundaries but tolerates dictated spacing', () => {
    expect(mentions('remplacement de la Grace Kluber Plex, B E. M, 41 132.', 'Klüberplex BEM 41-132')).toBe(true);
    expect(mentions('Brand Product 680', 'Product 68')).toBe(false);
    expect(mentions('Brand Product 68', 'Product 68')).toBe(true);
  });
  test('treats one product under two spellings of its brand as one decision', () => {
    const { candidates } = expertCandidates('En remplacement de la ISOFLEX NBU 15 TEMP -40°/130°C.', experts);
    expect(pickExpert(candidates)?.molydalEquivalent).toBe('LCH 700');
  });
  test('prefers the most specific curated name', () => {
    const { branded } = expertCandidates('Alternative product to Molykote D Paste', experts);
    expect(pickExpert(branded)?.molydalEquivalent).toBe('PW 30 AL');
  });
  test('stays undecided between manufacturers with different answers', () => {
    expect(pickExpert(expertCandidates('Product 68', experts).candidates)).toBeNull();
  });
  test('gives the scan the decision of a more specific reference', () => {
    expect(matchScannedExpert('CONDAT', 'CONDAT MILLENIUM 505/1', experts)?.molydalEquivalent).toBe('SCA 200');
    expect(matchScannedExpert('Kluber Lubrication', 'ISOFLEX NBU 15', experts)?.molydalEquivalent).toBe('LCH 700');
  });
  test('never lends a decision to another manufacturer in a scan', () => {
    expect(matchScannedExpert('Shell', 'ISOFLEX NBU 15', experts)).toBeNull();
    expect(matchScannedExpert('Shell', 'Product 68', experts)).toBeNull();
  });
});
