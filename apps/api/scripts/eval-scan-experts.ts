/**
 * Scan accuracy benchmark against expert decisions.
 *
 * Ground truth = the equivalences validated by Molydal experts in the admin
 * (expert_equivalences). A case is a production scan that was answered by the
 * AI (no expert mapping existed yet when it was scanned) and that an expert
 * later settled. Validation overwrites the scan's AI answer, so the original
 * answer is lost from the DB: this harness replays the stored photo through
 * the CURRENT pipeline (ImageAnalysisService.identifyProduct + findEquivalents,
 * the exact code the API runs) and scores it against the expert.
 *
 * Read-only: boots a minimal Nest context (no scheduler, no CRM, no email) and
 * never writes to the database. Must run where the DB, MinIO and keys live:
 *
 *   npm run build:eval
 *   node dist-eval/scripts/eval-scan-experts.js
 *
 * Env:
 *   SINCE=2026-09-01   scans created from this date
 *   LIMIT=0            cap the number of cases (0 = all)
 *   CONCURRENCY=4
 *   VISION_CACHE=eval-cache/vision.json   identification cache, keyed by scan
 *       id + VISION_MODEL. Re-runs reuse it so selection/retrieval changes are
 *       compared on identical inputs. NO_VISION_CACHE=1 to bypass.
 *   OUT=eval-cache/run.json               per-case results
 */

import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import * as fs from 'fs';
import * as path from 'path';
import { Readable } from 'stream';
import { PrismaModule } from '../src/prisma/prisma.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { RagModule } from '../src/chat/rag/rag.module';
import { StorageService } from '../src/storage/storage.service';
import { ImageAnalysisService, IdentifiedProduct } from '../src/scans/image-analysis.service';
import { ScanEmailNotificationService } from '../src/scans/scan-email-notification.service';
import { equivalenceKey, normalizeProductText } from '../src/common/utils/normalize';
import { loadPimAvailability, normalizePimProductName } from '../src/pim/pim-availability';

const SINCE = process.env.SINCE ?? '2026-09-01';
const LIMIT = parseInt(process.env.LIMIT ?? '0', 10);
const CONCURRENCY = parseInt(process.env.CONCURRENCY ?? '4', 10);
const VISION_MODEL = process.env.VISION_MODEL ?? 'gemini-3.1-flash-lite';
const SELECT_MODEL = process.env.SCAN_SELECT_MODEL ?? 'gemini-3.5-flash';
const VISION_CACHE = process.env.VISION_CACHE ?? 'eval-cache/vision.json';
const OUT = process.env.OUT ?? `eval-cache/run-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
const NONE = '∅ aucun équivalent';

@Module({
  imports: [ConfigModule.forRoot({ isGlobal: true }), PrismaModule, RagModule],
  providers: [
    ImageAnalysisService,
    StorageService,
    // Never notify anyone from a benchmark.
    { provide: ScanEmailNotificationService, useValue: { notifyCompletedScan: async () => undefined } },
  ],
})
class EvalModule {}

type Diagnosis =
  | 'pass'
  | 'not_identified' // Vision returned no usable product name
  | 'refused_in_candidates' // right product retrieved, selection answered none
  | 'refused_not_retrieved' // answered none, right product not retrieved
  | 'wrong_in_candidates' // right product retrieved, another one picked
  | 'wrong_not_retrieved' // another product picked, right one not retrieved
  | 'false_positive'; // expert says no equivalent, AI proposed one

interface Case {
  scanId: string;
  scannedAt: Date;
  photoKey: string;
  competitor: string;
  expected: string; // active catalogue name, or NONE
  expertRaw: string;
  catalogGap: boolean; // expert product is not an active catalogue name
}

const compact = (s: string) => normalizePimProductName(s).replace(/[^a-z0-9+]/g, '');
const same = (a: string, b: string) => !!a && !!b && compact(a) === compact(b);

async function pool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await worker(items[i]);
    }
  }));
  return out;
}

async function toBase64(stream: Readable): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
  return Buffer.concat(chunks).toString('base64');
}

async function loadCases(prisma: PrismaService): Promise<Case[]> {
  const [scans, experts, availability] = await Promise.all([
    prisma.scan.findMany({
      where: { createdAt: { gte: new Date(SINCE) }, photoKey: { not: null }, identifiedName: { not: null } },
      select: { id: true, createdAt: true, photoKey: true, identifiedBrand: true, identifiedName: true },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.expertEquivalence.findMany(),
    loadPimAvailability(prisma),
  ]);
  const byKey = new Map(experts.map((e) => [e.competitorKey, e]));
  const seen = new Set<string>();
  const cases: Case[] = [];
  for (const s of scans) {
    const key = equivalenceKey(s.identifiedBrand, s.identifiedName);
    const expert = byKey.get(key);
    // Only scans the AI answered: the expert decision came after the scan.
    if (!expert || expert.createdAt <= s.createdAt) continue;
    // One case per competitor (latest photo) so frequent scans don't dominate.
    if (seen.has(key)) continue;
    seen.add(key);
    const active = expert.noEquivalent ? null : availability.resolveActiveName(expert.molydalEquivalent);
    cases.push({
      scanId: s.id,
      scannedAt: s.createdAt,
      photoKey: s.photoKey!,
      competitor: `${s.identifiedBrand ?? '?'} | ${s.identifiedName}`,
      expected: expert.noEquivalent ? NONE : active ?? expert.molydalEquivalent,
      expertRaw: expert.noEquivalent ? NONE : expert.molydalEquivalent,
      catalogGap: !expert.noEquivalent && !active,
    });
  }
  return LIMIT > 0 ? cases.slice(0, LIMIT) : cases;
}

// Mirrors the brand-only / generic-name guard of analyzeImage.
const GENERIC = new Set(['graisse', 'huile', 'lubrifiant', 'grease', 'oil', 'lubricant', 'spray', 'aerosol', 'nettoyant', 'cleaner', 'produit', 'product']);
function usableName(id: IdentifiedProduct): boolean {
  const name = normalizeProductText(id.name);
  return !!name && name !== 'null' && name !== normalizeProductText(id.brand) && !GENERIC.has(name);
}

(async () => {
  const app = await NestFactory.createApplicationContext(EvalModule, { logger: ['error'] });
  const ias = app.get(ImageAnalysisService);
  const storage = app.get(StorageService);
  const prisma = app.get(PrismaService);
  const cases = await loadCases(prisma);

  fs.mkdirSync(path.dirname(VISION_CACHE), { recursive: true });
  const cache: Record<string, IdentifiedProduct> =
    !process.env.NO_VISION_CACHE && fs.existsSync(VISION_CACHE) ? JSON.parse(fs.readFileSync(VISION_CACHE, 'utf8')) : {};
  const saveCache = () => fs.writeFileSync(VISION_CACHE, JSON.stringify(cache));

  console.log(`\nBanc scans vs décisions expertes — ${cases.length} produits concurrents (depuis ${SINCE})`);
  console.log(`vision=${VISION_MODEL}  sélection=${SELECT_MODEL}\n`);

  let done = 0;
  const results = await pool(cases, CONCURRENCY, async (c) => {
    const cacheKey = `${VISION_MODEL}:${c.scanId}`;
    let identification = cache[cacheKey];
    try {
      if (!identification) {
        const b64 = await toBase64(await storage.download(c.photoKey));
        identification = await ias.identifyProduct(b64, 'image/jpeg');
        cache[cacheKey] = identification;
        saveCache();
      }
    } catch (e: any) {
      console.log(`SKIP ${c.competitor} — ${e.message}`);
      return null;
    }

    let picks: string[] = [];
    let candidates: string[] = [];
    let diagnosis: Diagnosis;
    if (!usableName(identification)) {
      diagnosis = c.expected === NONE ? 'pass' : 'not_identified';
    } else {
      const r = await ias.findEquivalents(identification, undefined, 'fr');
      picks = r.equivalents.map((e) => e.name);
      candidates = r.sources;
      const pick = picks[0] ?? '';
      const retrieved = candidates.some((s) => same(s, c.expected));
      if (c.expected === NONE) diagnosis = pick ? 'false_positive' : 'pass';
      else if (same(pick, c.expected)) diagnosis = 'pass';
      else if (!pick) diagnosis = retrieved ? 'refused_in_candidates' : 'refused_not_retrieved';
      else diagnosis = retrieved ? 'wrong_in_candidates' : 'wrong_not_retrieved';
    }
    done++;
    const icon = diagnosis === 'pass' ? '✅' : '❌';
    console.log(`${icon} [${done}/${cases.length}] ${c.competitor.slice(0, 50).padEnd(50)} attendu=${c.expected}${c.catalogGap ? ' (hors catalogue actif)' : ''}  IA=${picks[0] ?? '—'}  ${diagnosis === 'pass' ? '' : diagnosis}`);
    return {
      ...c,
      identification: { name: identification.name, brand: identification.brand, category: identification.category, format: identification.format, certifications: identification.certifications },
      picks,
      expectedRank: candidates.findIndex((s) => same(s, c.expected)),
      candidates,
      diagnosis,
    };
  }).then((r) => r.filter((x): x is NonNullable<typeof x> => !!x));

  const pct = (n: number, d: number) => (d ? `${n}/${d} = ${((100 * n) / d).toFixed(1)}%` : '—');
  const pass = (rs: typeof results) => rs.filter((r) => r.diagnosis === 'pass').length;
  const withEq = results.filter((r) => r.expected !== NONE && !r.catalogGap);
  const noEq = results.filter((r) => r.expected === NONE);
  const tally: Record<string, number> = {};
  for (const r of results) if (r.diagnosis !== 'pass') tally[r.diagnosis] = (tally[r.diagnosis] ?? 0) + 1;
  const byCategory: Record<string, { n: number; ok: number }> = {};
  for (const r of withEq) {
    const k = r.identification.category ?? 'inconnue';
    byCategory[k] ??= { n: 0, ok: 0 };
    byCategory[k].n++;
    if (r.diagnosis === 'pass') byCategory[k].ok++;
  }

  console.log('\n' + '━'.repeat(72));
  console.log(`  Global                               : ${pct(pass(results), results.length)}`);
  console.log(`  Avec équivalent (catalogue actif)    : ${pct(pass(withEq), withEq.length)}`);
  console.log(`  Sans équivalent selon l'expert       : ${pct(pass(noEq), noEq.length)}`);
  console.log(`  Expert → produit inactif/inconnu     : ${results.filter((r) => r.catalogGap).length} (exclus du score « avec équivalent »)`);
  console.log(`  Échecs : ${JSON.stringify(tally)}`);
  console.log('  Par catégorie (avec équivalent) :');
  for (const [k, v] of Object.entries(byCategory).sort((a, b) => b[1].n - a[1].n)) console.log(`    ${k.padEnd(28)} ${pct(v.ok, v.n)}`);
  console.log('━'.repeat(72));

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ meta: { SINCE, VISION_MODEL, SELECT_MODEL, at: new Date().toISOString(), tally }, results }, null, 2));
  console.log(`Résultats détaillés : ${OUT}\n`);
  await app.close();
  process.exit(0);
})();
