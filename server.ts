import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OriAnalyzeRequestInput, TriageRequestInput } from './server/gemini.ts';
import {
  computeInternalStaffRiskFlags,
  generateRuleBasedAnalyticsRecommendations,
  type MonthlyOversightStats,
} from './src/lib/policy.ts';
import { CLARIFICATION_SLOT_KEYS, type ClarificationSlotKey } from './src/types/triage.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function getCliArg(name: string): string | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === `--${name}` && args[i + 1]) {
      return args[i + 1];
    }
    if (arg.startsWith(`--${name}=`)) {
      return arg.slice(name.length + 3);
    }
  }
  return undefined;
}

const app = express();
const PORT = Number(getCliArg('port')) || Number(process.env.PORT) || 3000;
const HOST = getCliArg('host') || '0.0.0.0';

let geminiModulePromise: Promise<typeof import('./server/gemini.ts')> | null = null;
function getGeminiModule() {
  if (!geminiModulePromise) {
    geminiModulePromise = import('./server/gemini.ts');
  }
  return geminiModulePromise;
}

app.use(express.json({ limit: '12mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, hasKey: Boolean(process.env.GEMINI_API_KEY?.trim()) });
});

const ROUTE_TIMEOUT_MS = 14_500;
const VALID_SLOTS = new Set<string>(CLARIFICATION_SLOT_KEYS);

function withRouteTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) => {
      setTimeout(() => reject(new Error('GEMINI_TIMEOUT')), ROUTE_TIMEOUT_MS);
    }),
  ]);
}

function toSafeHebrewError(err: unknown): { code: string; reason: string } {
  const msg = err instanceof Error ? err.message : '';
  if (msg === 'GEMINI_API_KEY_MISSING') {
    return { code: 'GEMINI_API_KEY_MISSING', reason: 'מפתח שירות ה-AI אינו מוגדר בסביבת השרת' };
  }
  if (msg === 'GEMINI_TIMEOUT') {
    return { code: 'GEMINI_TIMEOUT', reason: 'חריגה מזמן ההמתנה לתגובת ה-AI' };
  }
  if (msg.includes('429') || msg.toLowerCase().includes('rate limit') || msg.toLowerCase().includes('quota')) {
    return { code: 'GEMINI_RATE_LIMIT', reason: 'עומס רגעי או מגבלת קצב בשירות ה-AI' };
  }
  return { code: 'GEMINI_UPSTREAM_ERROR', reason: 'שירות ה-AI אינו זמין כרגע' };
}

app.post('/api/triage', async (req, res) => {
  try {
    const body = req.body as Partial<TriageRequestInput> | undefined;
    if (
      !body ||
      typeof body.ticketId !== 'number' ||
      typeof body.unitAddress !== 'string' ||
      typeof body.clarificationCount !== 'number' ||
      !Array.isArray(body.messages) ||
      body.messages.length === 0
    ) {
      res.status(400).json({ error: 'קלט פנייה לא תקין', code: 'INVALID_INPUT' });
      return;
    }

    const sanitizedMessages = body.messages.slice(-12).map((m) => ({
      sender: m.sender === 'tenant' || m.sender === 'assistant' || m.sender === 'system' ? m.sender : 'tenant',
      text: typeof m.text === 'string' ? m.text.slice(0, 2000) : '',
      attachment:
        m.attachment && typeof m.attachment.dataUrl === 'string' && typeof m.attachment.mimeType === 'string'
          ? { mimeType: m.attachment.mimeType, dataUrl: m.attachment.dataUrl }
          : undefined,
    }));

    const answeredSlotKeys = Array.isArray(body.answeredSlotKeys)
      ? body.answeredSlotKeys.filter((s): s is ClarificationSlotKey => typeof s === 'string' && VALID_SLOTS.has(s))
      : [];

    const { analyzeTenantReportWithGemini } = await getGeminiModule();
    const result = await withRouteTimeout(
      analyzeTenantReportWithGemini({
        ticketId: body.ticketId,
        unitId: typeof body.unitId === 'string' ? body.unitId.slice(0, 80) : '',
        unitAddress: body.unitAddress.slice(0, 120),
        clarificationCount: Math.max(0, Math.min(3, body.clarificationCount)),
        answeredSlotKeys,
        userSkippedMedia: Boolean(body.userSkippedMedia),
        existingFacts: body.existingFacts,
        messages: sanitizedMessages,
      })
    );

    // Property history is evaluated ONLY internally for staff risk flags — NEVER sent to tenant-facing Gemini!
    const combinedText = sanitizedMessages
      .filter((m) => m.sender === 'tenant')
      .map((m) => m.text)
      .join('\n');
    const staffRiskFlags =
      typeof body.unitId === 'string' && Array.isArray(body.propertyHistory)
        ? computeInternalStaffRiskFlags(
            body.unitId,
            result.triage.category,
            combinedText,
            body.propertyHistory,
            result.extractedFacts.location
          )
        : [];

    res.json({
      ...result,
      triage: {
        ...result.triage,
        staffRiskFlags,
      },
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'UNKNOWN';
    console.error('[/api/triage] Gemini error:', rawMsg);
    const safe = toSafeHebrewError(err);
    res.status(503).json({
      error: safe.reason,
      code: safe.code,
    });
  }
});

app.post('/api/ori/analyze', async (req, res) => {
  try {
    const body = req.body as Partial<OriAnalyzeRequestInput> | undefined;
    if (
      !body ||
      typeof body.ticketId !== 'number' ||
      typeof body.danaNote !== 'string' ||
      body.danaNote.trim().length === 0 ||
      !Array.isArray(body.messages)
    ) {
      res.status(400).json({ error: 'נדרשת הערת דנה ופרטי פנייה תקינים', code: 'INVALID_INPUT' });
      return;
    }

    const { analyzeOriDilemmaWithGemini } = await getGeminiModule();
    const result = await withRouteTimeout(
      analyzeOriDilemmaWithGemini({
        ticketId: body.ticketId,
        unitAddress: typeof body.unitAddress === 'string' ? body.unitAddress.slice(0, 120) : '',
        tenantName: typeof body.tenantName === 'string' ? body.tenantName.slice(0, 80) : '',
        danaNote: body.danaNote.slice(0, 2000),
        initialProposedTrade: typeof body.initialProposedTrade === 'string' ? body.initialProposedTrade : null,
        triageReason: typeof body.triageReason === 'string' ? body.triageReason.slice(0, 1000) : '',
        messages: body.messages.slice(-12),
        propertyHistory: Array.isArray(body.propertyHistory) ? body.propertyHistory.slice(0, 10) : [],
      })
    );

    res.json(result);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'UNKNOWN';
    console.error('[/api/ori/analyze] Gemini error:', rawMsg);
    const safe = toSafeHebrewError(err);
    res.status(503).json({
      error: safe.reason,
      code: safe.code,
    });
  }
});

app.post('/api/ori/recommendations', async (req, res) => {
  try {
    const body = req.body as Partial<MonthlyOversightStats & { periodLabel?: string }> | undefined;
    if (
      !body ||
      typeof body.period !== 'string' ||
      typeof body.total !== 'number' ||
      typeof body.routedCount !== 'number' ||
      !Array.isArray(body.byCategory) ||
      !Array.isArray(body.byTrade)
    ) {
      res.status(400).json({ error: 'קלט סטטיסטיקות לא תקין', code: 'INVALID_INPUT' });
      return;
    }

    // Build strictly sanitized aggregate stats object (ensuring no personal text/PII)
    const sanitizedStats: MonthlyOversightStats = {
      period: body.period.slice(0, 20),
      filteredTickets: [],
      total: Math.max(0, Math.floor(body.total)),
      routedCount: Math.max(0, Math.floor(body.routedCount)),
      autoRoutedCount: Math.max(0, Math.floor(body.autoRoutedCount || 0)),
      manualRoutedCount: Math.max(0, Math.floor(body.manualRoutedCount || 0)),
      emergencyCount: Math.max(0, Math.floor(body.emergencyCount || 0)),
      pendingCount: Math.max(0, Math.floor(body.pendingCount || 0)),
      byCategory: body.byCategory
        .filter((c) => c && typeof c.label === 'string' && typeof c.count === 'number')
        .map((c) => ({ label: c.label.slice(0, 60), count: Math.max(0, Math.floor(c.count)) })),
      byTrade: body.byTrade
        .filter((t) => t && typeof t.label === 'string' && typeof t.count === 'number')
        .map((t) => ({ label: t.label.slice(0, 60), count: Math.max(0, Math.floor(t.count)) })),
      byActor: Array.isArray(body.byActor)
        ? body.byActor.map((a) => ({
            key: (a.key as any) || 'pending',
            label: typeof a.label === 'string' ? a.label.slice(0, 60) : '',
            count: Math.max(0, Math.floor(a.count || 0)),
          }))
        : [],
      quality: {
        routedTotal: Math.max(0, Math.floor(body.quality?.routedTotal || body.routedCount)),
        reviewedCount: Math.max(0, Math.floor(body.quality?.reviewedCount || 0)),
        unreviewedCount: Math.max(0, Math.floor(body.quality?.unreviewedCount || 0)),
        classificationReviewed: Math.max(0, Math.floor(body.quality?.classificationReviewed || 0)),
        classificationIncorrect: Math.max(0, Math.floor(body.quality?.classificationIncorrect || 0)),
        routingReviewed: Math.max(0, Math.floor(body.quality?.routingReviewed || 0)),
        routingIncorrect: Math.max(0, Math.floor(body.quality?.routingIncorrect || 0)),
        measuredErrorCases: Math.max(0, Math.floor(body.quality?.measuredErrorCases || 0)),
      },
    };

    const periodLabel = typeof body.periodLabel === 'string' ? body.periodLabel.slice(0, 40) : body.period;

    try {
      const { generateAnalyticsRecommendationsWithGemini } = await getGeminiModule();
      const geminiResult = await withRouteTimeout(
        generateAnalyticsRecommendationsWithGemini({
          period: sanitizedStats.period,
          periodLabel,
          total: sanitizedStats.total,
          routedCount: sanitizedStats.routedCount,
          autoRoutedCount: sanitizedStats.autoRoutedCount,
          manualRoutedCount: sanitizedStats.manualRoutedCount,
          emergencyCount: sanitizedStats.emergencyCount,
          pendingCount: sanitizedStats.pendingCount,
          byCategory: sanitizedStats.byCategory,
          byTrade: sanitizedStats.byTrade,
          byActor: sanitizedStats.byActor,
          quality: sanitizedStats.quality,
        })
      );
      res.json(geminiResult);
    } catch (aiErr) {
      console.warn('[/api/ori/recommendations] Gemini unavailable, using rule-based fallback:', aiErr instanceof Error ? aiErr.message : aiErr);
      const fallbackResult = generateRuleBasedAnalyticsRecommendations(sanitizedStats);
      res.json(fallbackResult);
    }
  } catch (err) {
    const safe = toSafeHebrewError(err);
    res.status(500).json({ error: safe.reason, code: safe.code });
  }
});


function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vitePromise = import('vite').then(({ createServer: createViteServer }) =>
      createViteServer({
        server: {
          middlewareMode: true,
          hmr: process.env.DISABLE_HMR === 'true' ? false : undefined,
        },
        appType: 'spa',
      })
    );

    vitePromise.catch((err) => {
      console.error('Vite dev middleware failed to initialize:', err);
    });

    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found');
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`Smart Property Management server listening on http://${HOST}:${PORT}`);
  });
}

startServer();
