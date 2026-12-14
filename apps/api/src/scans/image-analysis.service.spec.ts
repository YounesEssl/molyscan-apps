import { ImageAnalysisService } from './image-analysis.service';

const mockGenerateContent = jest.fn();
jest.mock('@google/generative-ai', () => ({
  GoogleGenerativeAI: jest.fn().mockImplementation(() => ({
    getGenerativeModel: () => ({ generateContent: mockGenerateContent }),
  })),
}));

describe('Scan equivalence integrity', () => {
  const identified = { name: 'Competitor 68', brand: 'Brand', type: 'oil', specs: 'ISO 68' };
  let service: ImageAnalysisService;
  let prisma: any;
  let vector: any;
  let scanEmailNotification: any;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma = {
      scan: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn().mockResolvedValue({ id: 'scan' }) },
      expertEquivalence: { findUnique: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]) },
      pimProduct: { findMany: jest.fn().mockResolvedValue([]) },
    };
    vector = { dualSearch: jest.fn().mockResolvedValue([]) };
    scanEmailNotification = { notifyCompletedScan: jest.fn().mockResolvedValue(undefined) };
    service = new ImageAnalysisService(
      { getOrThrow: () => 'test-key' } as any, prisma,
      { reformulateQuery: jest.fn().mockResolvedValue('oil ISO 68') } as any,
      vector, { upload: jest.fn() } as any, scanEmailNotification,
    );
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue(identified);
  });

  test('current expert correction wins over a historical AI guess', async () => {
    prisma.scan.findMany.mockResolvedValue([{ equivalentsJson: [{ name: 'OLD WRONG PRODUCT' }] }]);
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'H 125 AL', confidence: 100, noEquivalent: false });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents[0].name).toBe('H 125 AL');
    expect(prisma.scan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ scanEmailPending: true }),
    });
    expect(prisma.scan.findMany).not.toHaveBeenCalled();
    expect(vector.dualSearch).not.toHaveBeenCalled();
  });
  test('uses the expert decision of a curated name the label refines, like the assistant', async () => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, brand: 'CONDAT', name: 'CONDAT MILLENIUM 505/1' });
    prisma.expertEquivalence.findMany.mockResolvedValue([
      { competitorBrand: 'Condat', competitorName: 'Condat Millenium', molydalEquivalent: 'SCA 200', confidence: 100, noEquivalent: false },
    ]);
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents[0].name).toBe('SCA 200');
    expect(vector.dualSearch).not.toHaveBeenCalled();
  });
  test.each([
    { type: 'high temperature silicone sealant', category: 'other' },
    { type: 'colle epoxy', category: 'other' },
    { type: 'silicone sealant', category: 'grease' },
  ])('blocks a label that reads as a glue or sealant despite a positive expert mapping: %j', async (product) => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, name: 'BRIK-CEN CS-350', ...product });
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'AGL 30 AL', confidence: 85, noEquivalent: false });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user', undefined, undefined, undefined, 'fr-FR');
    expect(result).toMatchObject({ equivalents: [], sources: [], analysis: 'Produit qui n’existe pas dans la gamme Molydal.' });
    expect(vector.dualSearch).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(prisma.scan.create).toHaveBeenCalledWith({ data: expect.objectContaining({
      status: 'no_match', compatibility: null, molydalEquivalent: null, equivalentsJson: [],
      analysisText: result.analysis, scanEmailPending: true,
    }) });
    expect(scanEmailNotification.notifyCompletedScan).toHaveBeenCalledWith('scan');
  });
  test.each([
    { type: 'paste', category: 'adhesive' },
    { type: 'paste', category: 'sealant' },
  ])('blocks a glue or sealant category without a positive expert mapping: %j', async (product) => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, name: 'BRIK-CEN CS-350', ...product });
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: '', confidence: 0, noEquivalent: true });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.analysis).toBe('Produit qui n’existe pas dans la gamme Molydal.');
    prisma.expertEquivalence.findUnique.mockResolvedValue(null);
    expect((await service.analyzeImage('AA==', 'image/jpeg', 'user')).analysis).toBe('Produit qui n’existe pas dans la gamme Molydal.');
    expect(vector.dualSearch).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });
  test('an expert mapping overrides a sealant category the label does not state (Molykote 111 Compound)', async () => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, brand: 'Molykote', name: 'Molykote 111 Compound silicone', type: 'silicone compound', category: 'sealant' });
    prisma.expertEquivalence.findMany.mockResolvedValue([
      { competitorBrand: 'Molykote', competitorName: '111 Compound', molydalEquivalent: 'ALSI55', confidence: 100, noEquivalent: false },
    ]);
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents[0].name).toBe('ALSI55');
    expect(prisma.scan.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: 'matched', molydalEquivalent: 'ALSI55' }) });
  });
  test('does not block an ordinary silicone lubricant before expert matching', async () => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, type: 'silicone lubricant spray', category: 'general_lubricant_spray' });
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'SILICONES', confidence: 100, noEquivalent: false });
    expect((await service.analyzeImage('AA==', 'image/jpeg', 'user')).equivalents[0].name).toBe('SILICONES');
  });
  test('a non-food expert mapping never answers a food-grade lubricant', async () => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, name: 'HUILE SILICONE', type: 'silicone oil aerosol', category: 'general_lubricant_spray', certifications: ['NSF_H1'], applicationContext: ['food_contact'] });
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'SILICONES', confidence: 100, noEquivalent: false });
    prisma.pimProduct.findMany.mockImplementation(({ where }: any = {}) => Promise.resolve(where
      ? [{ name: 'SILICONES', foodGrade: false }]
      : [{ name: 'SILICONES', active: true, references: [] }]));
    await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(vector.dualSearch).toHaveBeenCalled();
    expect(prisma.scan.create.mock.calls[0][0].data.molydalEquivalent).not.toBe('SILICONES');
  });
  test('a food-grade expert mapping still answers a food-grade lubricant', async () => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, name: 'HUILE SILICONE 5057', certifications: ['NSF_H1'] });
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'SIL 240 AL', confidence: 100, noEquivalent: false });
    prisma.pimProduct.findMany.mockImplementation(({ where }: any = {}) => Promise.resolve(where
      ? [{ name: 'SIL 240 AL', foodGrade: true }]
      : [{ name: 'SIL 240 AL', active: true, references: [] }]));
    expect((await service.analyzeImage('AA==', 'image/jpeg', 'user')).equivalents[0].name).toBe('SIL 240 AL');
    expect(vector.dualSearch).not.toHaveBeenCalled();
  });
  test('blocks sealants in the selection function too, without asking the model for a closest match', async () => {
    const result = await (service as any).generateEquivalenceAnalysis({ ...identified, type: 'sealant' }, 'AGL 30 AL datasheet', ['AGL 30 AL']);
    expect(result.equivalents).toEqual([]);
    expect(result.analysis).toBe('Produit qui n’existe pas dans la gamme Molydal.');
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });
  test.each(['fr-FR', 'en-US'])('pins the requested language in the final selection instruction (%s)', async (language) => {
    mockGenerateContent.mockResolvedValue({ response: { text: () => JSON.stringify({
      equivalents: [{ name: 'H 125 AL', family: 'Oil', compatibility: 90, reason: 'Verified application' }], analysis: 'Verified application',
    }) } });
    await (service as any).generateEquivalenceAnalysis(identified, 'datasheet', ['H 125 AL'], 'English label text', language);
    const prompt = mockGenerateContent.mock.calls[0][0];
    expect(prompt).toContain(language.startsWith('fr') ? 'uniquement en français' : 'in English');
    expect(prompt).not.toBe('Molydal equivalent?');
  });

  test('expert no-equivalent decision is persisted without a product or model fallback', async () => {
    prisma.expertEquivalence.findUnique.mockResolvedValue({ noEquivalent: true, molydalEquivalent: '', confidence: 0 });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents).toEqual([]);
    expect(result.analysis).toContain('pas d’équivalent');
    expect(prisma.scan.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: 'no_match', molydalEquivalent: null, equivalentsJson: [], scanEmailPending: true }) });
    expect(vector.dualSearch).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(scanEmailNotification.notifyCompletedScan).toHaveBeenCalledWith('scan');
  });

  test('ignores an archived expert target and searches active candidates without inventing a no-equivalent decision', async () => {
    prisma.pimProduct.findMany.mockResolvedValue([{ name: 'STARNET', active: false }, { name: 'STARNET+', active: true }]);
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'STARNET', confidence: 100, noEquivalent: false });
    vector.dualSearch.mockResolvedValue([{ product_name: 'STARNET+', similarity: 0.9, chunk_text: 'Current datasheet' }]);
    mockGenerateContent.mockResolvedValue({ response: { text: () => JSON.stringify({ equivalents: [{ name: 'STARNET+', compatibility: 90, family: 'Cleaner', reason: 'Current datasheet' }], analysis: 'Current active product' }) } });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(vector.dualSearch).toHaveBeenCalled();
    expect(result.equivalents.map((e) => e.name)).toEqual(['STARNET+']);
    expect(result.analysis).not.toContain('experts');
  });

  test.each([
    { name: 'STARNET+', rows: [{ name: 'STARNET', active: false }, { name: 'STARNET+', active: true }] },
    { name: 'KL BIO', rows: [{ name: 'KL BIO', active: false }, { name: 'KL BIO', active: true }] },
    { name: 'EXPERT UNKNOWN', rows: [] },
  ])('preserves valid expert mappings for $name', async ({ name, rows }) => {
    prisma.pimProduct.findMany.mockResolvedValue(rows);
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: name, confidence: 100, noEquivalent: false });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents[0].name).toBe(name);
    expect(vector.dualSearch).not.toHaveBeenCalled();
  });

  test('sends every chunk, including the original FT, of the top 15 products', async () => {
    const chunk = (name: string, ft: boolean) => ({
      product_name: name, product_family: 'HUILES', similarity: 0.5,
      chunk_text: `${name} ${ft ? 'FT' : 'catalogue'}`,
      metadata: ft ? { source_kind: 'sellbase_technical_sheet' } : {},
    });
    vector.dualSearch.mockResolvedValue(Array.from({ length: 16 }, (_, i) => [chunk(`P${i}`, true), chunk(`P${i}`, false)]).flat());
    const analyze = jest.spyOn(service as any, 'generateEquivalenceAnalysis').mockResolvedValue({ equivalents: [], analysis: 'none' });

    await service.analyzeImage('AA==', 'image/jpeg', 'user');

    const [, context, sources] = analyze.mock.calls[0] as [unknown, string, string[]];
    expect(sources).toEqual(Array.from({ length: 15 }, (_, i) => `P${i}`));
    expect(context).toContain('P14 FT');
    expect(context).toContain('P14 catalogue');
    expect(context).not.toContain('P15');
  });

  test('saves the answer and notifies after an unrecognized scan', async () => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, name: '' });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(prisma.scan.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ analysisText: result.analysis, status: 'no_match', scanEmailPending: true }),
    });
    expect(scanEmailNotification.notifyCompletedScan).toHaveBeenCalledWith('scan');
  });

  test('an offline replay returns the saved scan without sending another email', async () => {
    prisma.scan.findUnique.mockResolvedValue({
      id: 'scan', userId: 'user', identifiedName: 'Competitor 68',
      identifiedBrand: 'Brand', identifiedType: 'oil', identifiedSpecs: 'ISO 68',
      analysisText: 'Existing answer', equivalentsJson: [],
    });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user', undefined, undefined, 'request');
    expect(result.analysis).toBe('Existing answer');
    expect(prisma.scan.create).not.toHaveBeenCalled();
    expect(scanEmailNotification.notifyCompletedScan).not.toHaveBeenCalled();
  });

  test('a notification failure never turns a saved scan into a failed request', async () => {
    scanEmailNotification.notifyCompletedScan.mockRejectedValue(new Error('provider unavailable'));
    prisma.expertEquivalence.findUnique.mockResolvedValue({ molydalEquivalent: 'H 125 AL', confidence: 100, noEquivalent: false });
    await expect(service.analyzeImage('AA==', 'image/jpeg', 'user')).resolves.toMatchObject({ id: 'scan' });
    expect(prisma.scan.create).toHaveBeenCalledTimes(1);
  });

  test.each([
    { note: 'Commander OLD25L.', expected: null },
    { note: 'Convient pour le nettoyage.', expected: 'Convient pour le nettoyage.' },
  ])('keeps an active expert mapping without repeating a discontinued code from its note: $note', async ({ note, expected }) => {
    const expert = { molydalEquivalent: 'STARNET+', confidence: 100, noEquivalent: false, note };
    prisma.expertEquivalence.findUnique.mockResolvedValue(expert);
    prisma.pimProduct.findMany.mockResolvedValue([{ name: 'STARNET+', active: true,
      references: [{ code: 'OLD25L', active: false }, { code: 'NEW5L', active: true }] }]);
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents[0].name).toBe('STARNET+');
    expect(JSON.stringify(result)).not.toContain('OLD25L');
    if (expected) expect(result.equivalents[0].reason).toBe(expected);
    expect(expert.note).toBe(note);
    expect(vector.dualSearch).not.toHaveBeenCalled();
  });

  test('empty retrieval does not ask a model to invent an equivalent', async () => {
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.equivalents).toEqual([]);
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  test.each([
    { name: 'Shell', brand: 'Shell' },
    { name: 'graisse', brand: 'Shell' },
  ])('does not propose an equivalent when Vision only reads $name', async ({ name, brand }) => {
    jest.spyOn(service as any, 'identifyProduct').mockResolvedValue({ ...identified, name, brand });
    const result = await service.analyzeImage('AA==', 'image/jpeg', 'user');
    expect(result.identified.name).toBe('');
    expect(result.equivalents).toEqual([]);
    expect(prisma.scan.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: 'no_match' }) });
    expect(vector.dualSearch).not.toHaveBeenCalled();
  });

  test('an idempotency key cannot expose another user’s scan', async () => {
    prisma.scan.findUnique.mockResolvedValue({ id: 'other-scan', userId: 'other-user' });
    await expect(service.analyzeImage('AA==', 'image/jpeg', 'user', undefined, undefined, 'request')).rejects.toThrow('already exists');
  });

  test.each([
    { equivalents: [{ name: 'INVENTED', family: 'Oil', compatibility: 99, reason: 'invented' }], analysis: 'INVENTED is best' },
    { equivalents: [{ name: 'H 125 AL', family: 'Oil', compatibility: '99', reason: 'invalid' }], analysis: 'invalid' },
    { equivalents: [{ name: 'H 125 AL', family: 'Oil', compatibility: 101, reason: 'invalid' }], analysis: 'invalid' },
    { equivalents: { name: 'H 125 AL' }, analysis: 'invalid' },
    { equivalents: [], analysis: 'INVENTED is best' },
  ])('rejects ungrounded or malformed output without leaking its prose: %j', async (payload) => {
    mockGenerateContent.mockResolvedValue({ response: { text: () => JSON.stringify(payload) } });
    const result = await (service as any).generateEquivalenceAnalysis(identified, 'datasheet', ['H 125 AL']);
    expect(result.equivalents).toEqual([]);
    expect(result.analysis).not.toContain('INVENTED');
    expect(result.analysis).not.toBe('invalid');
  });

  test('canonicalizes source names and ranks valid candidates before truncation', async () => {
    mockGenerateContent.mockResolvedValue({ response: { text: () => JSON.stringify({
      equivalents: [
        { name: 'h-125 al', family: 'Oil', compatibility: 80, reason: 'Datasheet confirms application' },
        { name: 'USAGOL AL', family: 'Oil', compatibility: 95, reason: 'Datasheet confirms application and viscosity' },
      ], analysis: 'Both datasheets support the application.',
    }) } });
    const result = await (service as any).generateEquivalenceAnalysis(identified, 'datasheet', ['H 125 AL', 'USAGOL AL']);
    expect(result.equivalents.map((entry: any) => entry.name)).toEqual(['USAGOL AL', 'H 125 AL']);
  });
});
