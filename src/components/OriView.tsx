import {
  AlertOctagon,
  ArrowLeft,
  BarChart3,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileText,
  History,
  ListFilter,
  Loader2,
  MapPin,
  MessageSquareText,
  RefreshCw,
  Scale,
  Sparkles,
  User,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { getMediaFromIndexedDb } from '../lib/mediaDb.ts';
import {
  buildCurrentConversationSummary,
  computeMonthlyOversightStats,
  formatHebrewYearMonth,
  generateRuleBasedAnalyticsRecommendations,
  getAvailableMonths,
  getRelevantPropertyHistory,
  getTicketAttributionIso,
  getTicketRoutingActorBucket,
  isTicketRoutedStatus,
  routeTicketWithTenantNotification,
  sanitizeLiteralExtractedFacts,
  saveTicketQualityReview,
  type RoutingActorBucket,
} from '../lib/policy.ts';
import { formatHebrewDateTime, formatHebrewTime } from '../lib/storage.ts';
import {
  TRADE_OPTIONS,
  type AnalyticsRecommendationsResult,
  type OriAiAnalysis,
  type PropertyHistoryRecord,
  type ReviewVerdict,
  type Ticket,
} from '../types/triage.ts';
import { MediaAttachmentView } from './MediaAttachmentView.tsx';
import { StatusPill, UrgencyPill } from './StatusPill.tsx';

interface OriViewProps {
  tickets: Ticket[];
  propertyHistory: PropertyHistoryRecord[];
  onUpdateTicket: (ticket: Ticket) => void;
}

type OriSubView = 'exceptions' | 'monthly' | 'reviews';
type MonthlyFilterMode = 'all' | 'routed' | 'pending' | 'unreviewed' | 'errors';

interface DonutChartSlice {
  key?: string;
  label: string;
  count: number;
  color: string;
}

interface SvgDonutChartProps {
  title: string;
  slices: DonutChartSlice[];
  total: number;
  emptyLabel?: string;
  selectedKey?: string;
  onSelectSlice?: (slice: DonutChartSlice) => void;
}

const CATEGORY_CHART_COLORS: Record<string, string> = {
'אינסטלציה וצנרת':'#0D9488','דוד שמש וחימום מים':'#0F70BC','איטום ורטיבות':'#D63860','כללי / לא מוגדר':'#64748B','תריסים וחלונות':'#8558C6',
  'חשמל': '#D97706',
  'מיזוג אוויר': '#0284C7',
  'דלתות ומנעולים': '#6366F1',
  'מעליות': '#7C3AED',
  'איטום ומבנה': '#E11D48',
  'אחר': '#64748B',
};

const ACTOR_CHART_COLORS: Record<string, string> = {
'דנה · ניהול פניות':'#0D9488','ממתין לטיפול':'#94A3B8','ניתוב אוטומטי (מערכת)':'#0284C7','מוקד חירום (הדמיה)':'#DC2626',
  'אורי · ניהול חריגים': '#6366F1',
  'אוטומטי (Gemini)': '#0284C7',
  'ממתין להכרעה': '#F59E0B',
};

function SvgDonutChart({
  title,
  slices,
  total,
  emptyLabel = 'אין נתונים בתקופה זו.',
  selectedKey,
  onSelectSlice,
}: SvgDonutChartProps) {
  const radius = 38;
  const strokeWidth = 14;
  const center = 50;
  const circumference = 2 * Math.PI * radius;

  const validSlices = slices.filter((s) => s.count > 0);
  let accumulatedDashOffset = 0;

  return (
    <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 flex flex-col justify-between">
      <div>
        <div className="flex items-center justify-between gap-2 mb-3">
          <h3 className="text-xs font-bold text-[#173956]">{title}</h3>
          <span className="text-[11px] text-slate-500 tabular-nums">סה״כ: {total}</span>
        </div>

        {total === 0 || validSlices.length === 0 ? (
          <div className="flex items-center justify-center py-8 text-center text-xs text-slate-500">
            {emptyLabel}
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row items-center gap-4">
            {/* SVG Donut */}
            <div className="relative w-28 h-28 shrink-0">
              <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                <circle
                  cx={center}
                  cy={center}
                  r={radius}
                  fill="none"
                  stroke="#E2E8F0"
                  strokeWidth={strokeWidth}
                />
                {validSlices.map((slice) => {
                  const ratio = slice.count / total;
                  const dashLength = ratio * circumference;
                  const offset = accumulatedDashOffset;
                  accumulatedDashOffset += dashLength;

                  const isSelected =
                    selectedKey && (selectedKey === slice.key || selectedKey === slice.label);

                  return (
                    <circle
                      key={slice.key || slice.label}
                      cx={center}
                      cy={center}
                      r={radius}
                      fill="none"
                      stroke={slice.color}
                      strokeWidth={isSelected ? strokeWidth + 3 : strokeWidth}
                      strokeDasharray={`${dashLength} ${circumference - dashLength}`}
                      strokeDashoffset={-offset}
                      className="transition-all duration-200 hover:opacity-85 cursor-pointer"
                      onClick={() => onSelectSlice?.(slice)}
                    >
                      <title>{`${slice.label}: ${slice.count} (${Math.round((slice.count / total) * 100)}%)`}</title>
                    </circle>
                  );
                })}
              </svg>
              {/* Center counter */}
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-base font-bold text-[#173956] tabular-nums leading-none">
                  {total}
                </span>
                <span className="text-[10px] text-slate-400 mt-0.5">פניות</span>
              </div>
            </div>

            {/* Hebrew Legend with counts */}
            <div className="flex-1 w-full space-y-1 ops-scroll max-h-36 overflow-y-auto">
              {slices.map((slice) => {
                const pct = total > 0 ? Math.round((slice.count / total) * 100) : 0;
                const isSelected =
                  selectedKey && (selectedKey === slice.key || selectedKey === slice.label);

                return (
                  <button
                    key={slice.key || slice.label}
                    type="button"
                    onClick={() => onSelectSlice?.(slice)}
                    className={`w-full flex items-center justify-between text-xs px-2 py-1 rounded-md transition-colors text-right cursor-pointer ${
                      isSelected ? 'bg-indigo-100/90 font-semibold' : 'hover:bg-white'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: slice.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate text-slate-700">{slice.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 tabular-nums">
                      <span className="font-bold text-[#173956]">{slice.count}</span>
                      <span className="text-[11px] text-slate-400">({pct}%)</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      
    </div>
  );
}

export function OriView({ tickets, propertyHistory, onUpdateTicket }: OriViewProps) {
  const [subView, setSubView] = useState<OriSubView>('exceptions');

  const escalatedOrDecidedTickets = tickets
    .filter(
      (t) =>
        t.status === 'pending_ori' ||
        t.danaNote !== null ||
        t.decidedBy === 'אורי · ניהול חריגים'
    )
    .sort((a, b) => {
      if (a.status === 'pending_ori' && b.status !== 'pending_ori') return -1;
      if (a.status !== 'pending_ori' && b.status === 'pending_ori') return 1;
      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });

  const [selectedId, setSelectedId] = useState<number>(() => {
    const firstPending = escalatedOrDecidedTickets.find((t) => t.status === 'pending_ori');
    return firstPending?.id ?? escalatedOrDecidedTickets[0]?.id ?? 1041;
  });

  const [narrowPanel, setNarrowPanel] = useState<'detail' | 'queue'>('detail');
  const [finalTrade, setFinalTrade] = useState<string>('חשמלאי');
  const [decisionReason, setDecisionReason] = useState('');
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [isAnalyzingId, setIsAnalyzingId] = useState<number | null>(null);
  const inFlightTicketRef = useRef<number | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  // Monthly Oversight State
  const availableMonths = useMemo(() => getAvailableMonths(tickets), [tickets]);
  const [selectedPeriod, setSelectedPeriod] = useState<string>(() => availableMonths[0] ?? 'all');
  const [monthlyFilter, setMonthlyFilter] = useState<MonthlyFilterMode>('all');
  const [monthlyCategoryFilter, setMonthlyCategoryFilter] = useState<string>('all');
  const [monthlyTradeFilter, setMonthlyTradeFilter] = useState<string>('all');
  const [monthlyActorFilter, setMonthlyActorFilter] = useState<RoutingActorBucket | 'all'>('all');
  const [drilldownTicketId, setDrilldownTicketId] = useState<number | null>(null);

  // Quality review draft state for currently opened drilldown case
  const [reviewClassVerdict, setReviewClassVerdict] = useState<ReviewVerdict>('unreviewed');
  const [reviewRouteVerdict, setReviewRouteVerdict] = useState<ReviewVerdict>('unreviewed');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewSavedNotice, setReviewSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      inFlightTicketRef.current = null;
    };
  }, []);

  // Keep selectedPeriod valid if tickets reset/change
  useEffect(() => {
    if (selectedPeriod !== 'all' && !availableMonths.includes(selectedPeriod)) {
      setSelectedPeriod(availableMonths[0] ?? 'all');
    }
  }, [availableMonths, selectedPeriod]);

  const selectedTicket =
    escalatedOrDecidedTickets.find((t) => t.id === selectedId) ??
    escalatedOrDecidedTickets[0] ??
    null;

  const selectedTenantTexts = selectedTicket
    ? selectedTicket.messages.filter((m) => m.sender === 'tenant').map((m) => m.text)
    : [];
  const selectedLiteralFacts = selectedTicket
    ? sanitizeLiteralExtractedFacts(selectedTicket.intakeFacts ?? {}, selectedTenantTexts)
    : null;
  const selectedSummary = selectedTicket
    ? buildCurrentConversationSummary(selectedTicket)
    : null;

  const unitHistory = selectedTicket
    ? getRelevantPropertyHistory(
        {
          unitId: selectedTicket.unitId,
          category: selectedTicket.triage.category,
          combinedText: selectedTenantTexts.join('\n'),
          location: selectedLiteralFacts?.location ?? null,
        },
        propertyHistory
      )
    : [];

  const runOriAnalysis = async (ticket: Ticket) => {
    if (!ticket.danaNote || inFlightTicketRef.current === ticket.id) return;
    activeAbortRef.current?.abort();
    const controller = new AbortController();
    activeAbortRef.current = controller;
    inFlightTicketRef.current = ticket.id;
    setIsAnalyzingId(ticket.id);

    let timedOut = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const tenantTexts = ticket.messages.filter((m) => m.sender === 'tenant').map((m) => m.text);
      const literalFacts = sanitizeLiteralExtractedFacts(ticket.intakeFacts ?? {}, tenantTexts);
      const relevantHistory = getRelevantPropertyHistory(
        {
          unitId: ticket.unitId,
          category: ticket.triage.category,
          combinedText: tenantTexts.join('\n'),
          location: literalFacts.location,
        },
        propertyHistory
      );
      const apiMessages = await Promise.all(
        ticket.messages.map(async (m) => {
          if (!m.attachment) return { sender: m.sender, text: m.text };
          const resolvedDataUrl =
            m.attachment.dataUrl ?? (await getMediaFromIndexedDb(m.attachment.mediaId));
          return {
            sender: m.sender,
            text: m.text,
            attachment: resolvedDataUrl
              ? { mimeType: m.attachment.mimeType, dataUrl: resolvedDataUrl }
              : undefined,
          };
        })
      );

      const fetchPromise = fetch('/api/ori/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ticketId: ticket.id,
          unitAddress: ticket.unitAddress,
          tenantName: ticket.tenantName,
          danaNote: ticket.danaNote,
          initialProposedTrade: ticket.triage.proposedTrade,
          triageReason: ticket.triage.reason,
          messages: apiMessages,
          propertyHistory: relevantHistory,
        }),
      });

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          timedOut = true;
          controller.abort();
          reject(new Error('חריגה מזמן ההמתנה לניתוח ה-AI (15 שניות)'));
        }, 15_500);
      });

      const response = await Promise.race([fetchPromise, timeoutPromise]);

      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `שגיאת שרת (${response.status})`);
      }

      const analysis = (await response.json()) as OriAiAnalysis;
      onUpdateTicket({
        ...ticket,
        oriAiAnalysis: {
          ...analysis,
          usedFallback: false,
          source: 'gemini',
        },
      });
    } catch (err) {
      if (!timedOut && controller.signal.aborted) {
        return;
      }

      const rawReason = err instanceof Error ? err.message : 'שגיאת תקשורת מול שירות ה-AI';
      const safeReason = timedOut
        ? 'חריגה מזמן ההמתנה לניתוח ה-AI (15 שניות)'
        : rawReason;

      const fallbackAnalysis: OriAiAnalysis = {
        abstained: true,
        abstainReason: `מצב גיבוי מקומי (${safeReason}): נדרשת הכרעה ידנית של המנהל על בסיס הערת דנה, התמליל והיסטוריית הדירה.`,
        summary: 'לא התקבל ניתוח אוטומטי עקב אי-זמינות שירות ה-AI.',
        alternatives: [],
        recommendedTrade: null,
        recommendationReasoning:
          'המערכת נמנעת מהצעה אוטומטית במצב גיבוי כדי לא לגרום לניתוב שגוי.',
        usedFallback: true,
        source: 'local_fallback',
        fallbackReason: safeReason,
        generatedAt: new Date().toISOString(),
      };
      onUpdateTicket({
        ...ticket,
        oriAiAnalysis: fallbackAnalysis,
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (inFlightTicketRef.current === ticket.id) {
        inFlightTicketRef.current = null;
      }
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (mountedRef.current) {
        setIsAnalyzingId(null);
      }
    }
  };

  useEffect(() => {
    if (subView !== 'exceptions' || !selectedTicket) return;
    setDecisionError(null);
    setActionBanner(null);

    const suggested =
      selectedTicket.oriAiAnalysis?.recommendedTrade ??
      selectedTicket.oriAiAnalysis?.alternatives[0]?.trade ??
      selectedTicket.triage.proposedTrade ??
      'אינסטלטור';
    setFinalTrade(suggested);

    if (
      selectedTicket.oriAiAnalysis &&
      !selectedTicket.oriAiAnalysis.abstained &&
      selectedTicket.oriAiAnalysis.recommendationReasoning
    ) {
      setDecisionReason(selectedTicket.oriAiAnalysis.recommendationReasoning);
    } else {
      setDecisionReason('');
    }

    if (
      selectedTicket.status === 'pending_ori' &&
      !selectedTicket.oriAiAnalysis &&
      selectedTicket.danaNote
    ) {
      void runOriAnalysis(selectedTicket);
    }

    return () => {
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      inFlightTicketRef.current = null;
      setIsAnalyzingId(null);
    };
  }, [subView, selectedTicket?.id, selectedTicket?.status, selectedTicket?.oriAiAnalysis?.generatedAt]);

  const handleApproveDecision = () => {
    if (!selectedTicket || selectedTicket.status !== 'pending_ori') return;
    const trimmedReason = decisionReason.trim();
    if (trimmedReason.length < 5) {
      setDecisionError('יש להזין נימוק קצר להכרעה לצורך תיעוד ביומן הבקרה.');
      return;
    }
    setDecisionError(null);

    const updated = routeTicketWithTenantNotification(selectedTicket, {
      actor: 'אורי · ניהול חריגים',
      finalTrade,
      decisionReason: trimmedReason,
    });

    onUpdateTicket(updated);
    setActionBanner(
      `ההכרעה נשמרה: פנייה #${updated.id} נותבה בהצלחה אל ${finalTrade}. הודעת עדכון נשלחה לצ׳אט הדייר בהדמיה (לא הוזמן ביקור).`
    );
  };

  const pendingOriCount = tickets.filter((t) => t.status === 'pending_ori').length;

  const historySignalSummary =
    unitHistory.length > 0
      ? unitHistory[0].summary
      : selectedTicket?.triage.staffRiskFlags?.length
        ? selectedTicket.triage.staffRiskFlags[0]
        : null;

  // Monthly Oversight Computations
  const monthlyStats = useMemo(
    () => computeMonthlyOversightStats(tickets, selectedPeriod),
    [tickets, selectedPeriod]
  );

  const drilldownFilteredList = useMemo(() => {
    return monthlyStats.filteredTickets
      .filter((t) => {
        if (monthlyFilter === 'routed' && !isTicketRoutedStatus(t.status)) return false;
        if (monthlyFilter === 'pending' && isTicketRoutedStatus(t.status)) return false;
        if (monthlyFilter === 'unreviewed') {
          if (!isTicketRoutedStatus(t.status)) return false;
          const qr = t.qualityReview;
          if (qr && (qr.classificationVerdict !== 'unreviewed' || qr.routingVerdict !== 'unreviewed')) {
            return false;
          }
        }
        if (monthlyFilter === 'errors') {
          if (!isTicketRoutedStatus(t.status)) return false;
          const qr = t.qualityReview;
          if (!qr || (qr.classificationVerdict !== 'incorrect' && qr.routingVerdict !== 'incorrect')) {
            return false;
          }
        }
        if (monthlyCategoryFilter !== 'all' && t.triage.category !== monthlyCategoryFilter) {
          return false;
        }
        if (monthlyTradeFilter !== 'all') {
          const tradeLabel = t.finalTrade ?? t.triage.proposedTrade ?? 'לא צוין';
          if (!isTicketRoutedStatus(t.status) || tradeLabel !== monthlyTradeFilter) return false;
        }
        if (
          monthlyActorFilter !== 'all' &&
          getTicketRoutingActorBucket(t) !== monthlyActorFilter
        ) {
          return false;
        }
        return true;
      })
      .sort(
        (a, b) =>
          new Date(getTicketAttributionIso(b)).getTime() -
          new Date(getTicketAttributionIso(a)).getTime()
      );
  }, [
    monthlyStats.filteredTickets,
    monthlyFilter,
    monthlyCategoryFilter,
    monthlyTradeFilter,
    monthlyActorFilter,
  ]);

  const drilldownTicket =
    tickets.find((t) => t.id === drilldownTicketId) ??
    drilldownFilteredList[0] ??
    null;

  useEffect(() => {
    if (!drilldownTicket) return;
    setReviewClassVerdict(drilldownTicket.qualityReview?.classificationVerdict ?? 'unreviewed');
    setReviewRouteVerdict(drilldownTicket.qualityReview?.routingVerdict ?? 'unreviewed');
    setReviewNote(drilldownTicket.qualityReview?.note ?? '');
    setReviewSavedNotice(null);
  }, [drilldownTicket?.id]);

  const handleSaveQualityReview = () => {
    if (!drilldownTicket || !isTicketRoutedStatus(drilldownTicket.status)) return;
    const updated = saveTicketQualityReview(drilldownTicket, {
      classificationVerdict: reviewClassVerdict,
      routingVerdict: reviewRouteVerdict,
      note: reviewNote,
    });
    onUpdateTicket(updated);
    setReviewSavedNotice('הערכת בקרת האיכות נשמרה ביומן הפנימי.');
  };

  const drilldownTenantTexts = drilldownTicket
    ? drilldownTicket.messages.filter((m) => m.sender === 'tenant').map((m) => m.text)
    : [];
  const drilldownLiteral = drilldownTicket
    ? sanitizeLiteralExtractedFacts(drilldownTicket.intakeFacts ?? {}, drilldownTenantTexts)
    : null;
  const drilldownSummary = drilldownTicket
    ? buildCurrentConversationSummary(drilldownTicket)
    : null;
  const drilldownHistory = drilldownTicket
    ? getRelevantPropertyHistory(
        {
          unitId: drilldownTicket.unitId,
          category: drilldownTicket.triage.category,
          combinedText: drilldownTenantTexts.join('\n'),
          location: drilldownLiteral?.location ?? null,
        },
        propertyHistory
      )
    : [];

  const maxCategoryCount = Math.max(1, ...monthlyStats.byCategory.map((c) => c.count));
  const maxTradeCount = Math.max(1, ...monthlyStats.byTrade.map((t) => t.count));

  const hasActiveMonthlySubfilters =
    monthlyFilter !== 'all' ||
    monthlyCategoryFilter !== 'all' ||
    monthlyTradeFilter !== 'all' ||
    monthlyActorFilter !== 'all';

  // AI Recommendations State
  const [recommendationsResult, setRecommendationsResult] = useState<AnalyticsRecommendationsResult | null>(null);
  const [isLoadingRecs, setIsLoadingRecs] = useState<boolean>(false);
  const [recsError, setRecsError] = useState<string | null>(null);

const requestVersion = useRef(0);
  useEffect(() => {
requestVersion.current++; setIsLoadingRecs(false); setRecommendationsResult(null);
    setRecsError(null);
  }, [selectedPeriod, tickets]);

  const handleGenerateRecommendations = async () => {
const version = ++requestVersion.current; setIsLoadingRecs(true);
    setRecsError(null);
    try {
      const res = await fetch('/api/ori/recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period: selectedPeriod,
            total: monthlyStats.total, routedCount: monthlyStats.routedCount,
            autoRoutedCount: monthlyStats.autoRoutedCount, manualRoutedCount: monthlyStats.manualRoutedCount,
            emergencyCount: monthlyStats.emergencyCount, pendingCount: monthlyStats.pendingCount,
            byCategory: monthlyStats.byCategory.map(({label,count})=>({label,count})),
            byTrade: monthlyStats.byTrade.map(({label,count})=>({label,count})),
            byActor: monthlyStats.byActor.map(({key,label,count})=>({key,label,count})),
            quality: monthlyStats.quality,
        }),
      });
      if (!res.ok) {
        throw new Error(`שגיאת שרת (${res.status})`);
      }
      const data = (await res.json()) as AnalyticsRecommendationsResult;
if (version === requestVersion.current) setRecommendationsResult(data);
    } catch {
      // Deterministic grounded fallback on error or timeout
      const fallback = generateRuleBasedAnalyticsRecommendations(monthlyStats);
if (version === requestVersion.current) setRecommendationsResult(fallback);
    } finally {
if (version === requestVersion.current) setIsLoadingRecs(false);
    }
  };

  const categorySlices = useMemo(() => {
    return monthlyStats.byCategory.map((c, i) => ({
      key: c.label,
      label: c.label,
      count: c.count,
      color:
        CATEGORY_CHART_COLORS[c.label] ??
        ['#0D9488', '#6366F1', '#D97706', '#0284C7', '#E11D48', '#7C3AED', '#059669'][i % 7],
    }));
  }, [monthlyStats.byCategory]);

  const actorSlices = useMemo(() => {
    return monthlyStats.byActor.map((a) => ({
      key: a.key,
      label: a.label,
      count: a.count,
      color: ACTOR_CHART_COLORS[a.label] ?? '#64748B',
    }));
  }, [monthlyStats.byActor]);

  return (
    <div className="mx-auto max-w-[1380px] px-2.5 py-2.5 sm:px-6 sm:py-4">
      {/* Ori Top Bar: Role Distinction (Indigo) + Internal View Switch (תור חריגים / בקרה חודשית) */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 border-r-4 border-r-indigo-600 bg-white px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2.5 w-2.5 rounded-full bg-indigo-600" aria-hidden="true" />
            <span className="text-sm font-bold text-indigo-900">אורי · ניהול חריגים ובקרה</span>
          </div>

          <nav aria-label="תצוגות מנהל חריגים" className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 p-0.5">
            <button
              type="button"
              onClick={() => setSubView('exceptions')}
              aria-pressed={subView === 'exceptions'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[34px] ${
                subView === 'exceptions'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-indigo-900 hover:bg-indigo-100/70'
              }`}
            >
              <Scale className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>תור חריגים</span>
              {pendingOriCount > 0 && (
                <span
                  className={`inline-flex h-4 min-w-4 items-center justify-center rounded px-1 text-[11px] font-bold tabular-nums ${
                    subView === 'exceptions'
                      ? 'bg-white/25 text-white'
                      : 'bg-indigo-200 text-indigo-900'
                  }`}
                >
                  {pendingOriCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setSubView('monthly')}
              aria-pressed={subView === 'monthly'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[34px] ${
                subView === 'monthly'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-indigo-900 hover:bg-indigo-100/70'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>בקרה חודשית</span>
            </button>

            <button
              type="button"
              onClick={() => setSubView('reviews')}
              aria-pressed={subView === 'reviews'}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[34px] ${
                subView === 'reviews'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-indigo-900 hover:bg-indigo-100/70'
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>בדיקת ניתובים</span>
              {monthlyStats.quality.unreviewedCount > 0 && (
                <span
                  className={`inline-flex h-4 min-w-4 items-center justify-center rounded px-1 text-[11px] font-bold tabular-nums ${
                    subView === 'reviews'
                      ? 'bg-white/25 text-white'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                  title="פניות שטרם נבדקו"
                >
                  {monthlyStats.quality.unreviewedCount}
                </span>
              )}
            </button>
          </nav>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600 tabular-nums">
          {subView === 'exceptions' && (
            <>
              <span>
                ממתינות להכרעה:{' '}
                <strong className="font-bold text-indigo-900">{pendingOriCount}</strong>
              </span>
              <button
                type="button"
                onClick={() => setNarrowPanel((prev) => (prev === 'queue' ? 'detail' : 'queue'))}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 whitespace-nowrap cursor-pointer xl:hidden min-h-[34px]"
              >
                <ListFilter className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                <span>
                  {narrowPanel === 'queue'
                    ? 'חזרה לפנייה'
                    : `תור חריגים (${escalatedOrDecidedTickets.length})`}
                </span>
              </button>
            </>
          )}


          {subView === 'reviews' && hasActiveMonthlySubfilters && (
            <button
              type="button"
              onClick={() => {
                setMonthlyFilter('all');
                setMonthlyCategoryFilter('all');
                setMonthlyTradeFilter('all');
                setMonthlyActorFilter('all');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 cursor-pointer min-h-[34px]"
            >
              <span>נקה סינונים</span>
            </button>
          )}
        </div>
      </div>

      {subView === 'exceptions' && (
        /* VIEW 1: EXCEPTIONS QUEUE & DECISION FLOW */
        <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 border-t-4 border-t-indigo-600 bg-white xl:flex-row xl:min-h-[calc(100vh-192px)]">
          {/* Pending Escalations Queue */}
          <aside
            aria-label="תור חריגים והכרעות"
            className={`w-full flex-col border-slate-200 bg-white xl:w-80 xl:shrink-0 xl:border-l xl:max-h-[calc(100vh-192px)] ${
              narrowPanel === 'queue' ? 'flex' : 'hidden xl:flex'
            }`}
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <span className="text-[15px] font-bold text-indigo-950">
                תור חריגים ({escalatedOrDecidedTickets.length})
              </span>
              <button
                type="button"
                onClick={() => setNarrowPanel('detail')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#173956] hover:bg-slate-50 xl:hidden cursor-pointer min-h-[34px]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                <span>חזרה</span>
              </button>
            </div>

            <div className="ops-scroll flex-1 overflow-y-auto divide-y divide-slate-100">
              {escalatedOrDecidedTickets.length === 0 ? (
                <div className="p-6 text-center text-sm text-slate-500">
                  אין כרגע פניות חריגות בתור.
                </div>
              ) : (
                escalatedOrDecidedTickets.map((t) => {
                  const isSelected = selectedTicket?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(t.id);
                        setNarrowPanel('detail');
                      }}
                      className={`w-full text-right px-4 py-3 transition-colors cursor-pointer hover:bg-slate-50 ${
                        isSelected ? 'bg-indigo-50/70 border-r-4 border-r-indigo-600' : 'bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono-tabular text-xs font-bold text-indigo-950">
                            #{t.id}
                          </span>
                          <UrgencyPill urgency={t.triage.urgency} />
                        </div>
                        <span className="text-xs text-slate-500 tabular-nums shrink-0">
                          {formatHebrewDateTime(t.updatedAt)}
                        </span>
                      </div>
                      <p className="mt-1 text-[15px] font-semibold text-[#102436] line-clamp-1">
                        {t.title}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600 truncate">
                        {t.tenantName} · {t.unitAddress}
                      </p>
                      <div className="mt-1.5 flex items-center justify-between gap-1.5">
                        <StatusPill ticket={t} audience="staff" compact />
                        {t.finalTrade && (
                          <span className="text-[11px] font-semibold text-indigo-800 truncate">
                            {t.finalTrade}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* Escalation Review & Decision Panel */}
          <section
            aria-label="בחינת חריג והכרעה"
            className={`flex-1 min-w-0 flex-col bg-white ${
              narrowPanel === 'detail' ? 'flex' : 'hidden xl:flex'
            }`}
          >
            {!selectedTicket ? (
              <div className="p-8 text-center text-[15px] text-slate-500">
                בחר פנייה מתור החריגים לצפייה בדילמה ולקבלת החלטה.
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {/* 1. Header + Dana's Exact Dilemma Note */}
                <div className="px-4 py-4 sm:px-6 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-mono-tabular text-sm font-bold text-indigo-950">
                          #{selectedTicket.id}
                        </span>
                        <StatusPill ticket={selectedTicket} audience="staff" />
                        <UrgencyPill urgency={selectedTicket.triage.urgency} />
                        {selectedTicket.oriAiAnalysis &&
                          (selectedTicket.oriAiAnalysis.usedFallback ? (
                            <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                              <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>מקור: גיבוי מקומי</span>
                            </span>
                          ) : (
                            <span className="text-xs font-medium text-indigo-700">
                              מקור: Gemini
                            </span>
                          ))}
                      </div>

                      <h2 className="mt-1.5 text-lg sm:text-xl font-bold text-[#173956]">
                        {selectedTicket.title}
                      </h2>

                      <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <User className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          {selectedTicket.tenantName}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-indigo-600" aria-hidden="true" />
                          {selectedTicket.unitAddress}
                        </span>
                        <span>
                          הצעה ראשונית:{' '}
                          <strong className="text-[#173956]">
                            {selectedTicket.triage.proposedTrade ?? 'ללא'}
                          </strong>
                        </span>
                      </div>
                    </div>

                    {selectedTicket.danaNote && (
                      <button
                        type="button"
                        onClick={() => void runOriAnalysis(selectedTicket)}
                        disabled={isAnalyzingId === selectedTicket.id}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-2 text-xs font-semibold text-indigo-900 hover:bg-indigo-50 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer min-h-[38px]"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${isAnalyzingId === selectedTicket.id ? 'animate-spin' : ''}`}
                          aria-hidden="true"
                        />
                        <span>רענן ניתוח</span>
                      </button>
                    )}
                  </div>

                  {actionBanner && (
                    <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-900">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                      <span>{actionBanner}</span>
                    </div>
                  )}

                  {/* Prominent Internal Note from Dana */}
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                        <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>ההתלבטות של דנה (לצוות בלבד):</span>
                      </span>
                      {selectedTicket.danaEscalatedAt && (
                        <span className="font-mono-tabular text-xs text-indigo-700">
                          {formatHebrewDateTime(selectedTicket.danaEscalatedAt)}
                        </span>
                      )}
                    </div>
                    <p className="text-[15px] leading-relaxed text-[#102436]">
                      {selectedTicket.danaNote ?? 'לא צורפה הערה.'}
                    </p>
                  </div>
                </div>

                {/* 2. AI Recommendation & Up to 2 Justified Alternatives */}
                <div className="px-4 py-4 sm:px-6 space-y-3">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                    <h3 className="text-[15px] font-bold text-[#173956]">המלצה וחלופות</h3>
                  </div>

                  {isAnalyzingId === selectedTicket.id ? (
                    <div className="flex items-center gap-2.5 py-4 text-[15px] text-slate-600">
                      <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
                      <span>מנתח את הדילמה של דנה מול הדיווח והיסטוריית היחידה...</span>
                    </div>
                  ) : selectedTicket.oriAiAnalysis ? (
                    <div className="space-y-3">
                      {selectedTicket.oriAiAnalysis.usedFallback && (
                        <div className="flex items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-sm font-medium text-amber-900">
                          <AlertOctagon className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                          <span>
                            מצב גיבוי מקומי: {selectedTicket.oriAiAnalysis.fallbackReason ?? 'שירות ה-AI אינו זמין כרגע'} — ההכרעה מועברת לשיקול דעת המנהל.
                          </span>
                        </div>
                      )}

                      {selectedTicket.oriAiAnalysis.abstained ? (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3">
                          <p className="text-xs font-bold text-amber-900">
                            הימנעות מהמלצה אוטומטית (נדרש אימות נוסף)
                          </p>
                          <p className="mt-1 text-[15px] leading-relaxed text-amber-950">
                            {selectedTicket.oriAiAnalysis.abstainReason}
                          </p>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-4 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-bold text-indigo-900">
                              המלצת המערכת המבוססת ראיות
                            </span>
                            <span className="rounded-md bg-indigo-600 px-2.5 py-0.5 text-xs font-bold text-white">
                              {selectedTicket.oriAiAnalysis.recommendedTrade}
                            </span>
                          </div>
                          <p className="mt-1.5 text-[15px] leading-relaxed text-[#102436]">
                            {selectedTicket.oriAiAnalysis.recommendationReasoning}
                          </p>
                        </div>
                      )}

                      {selectedTicket.oriAiAnalysis.alternatives.length > 0 && (
                        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                          {selectedTicket.oriAiAnalysis.alternatives.slice(0, 2).map((alt, idx) => (
                            <div
                              key={idx}
                              className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5 flex flex-col justify-between"
                            >
                              <div>
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[15px] font-bold text-[#173956]">
                                    חלופה {idx + 1}: {alt.trade}
                                  </span>
                                  {selectedTicket.status === 'pending_ori' && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setFinalTrade(alt.trade);
                                        setDecisionReason(alt.rationale);
                                      }}
                                      className="rounded-md border border-indigo-300 bg-white px-2.5 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-50 whitespace-nowrap cursor-pointer min-h-[32px]"
                                    >
                                      בחר חלופה
                                    </button>
                                  )}
                                </div>
                                <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                                  {alt.rationale}
                                </p>
                              </div>

                              {alt.evidenceUsed.length > 0 && (
                                <div className="mt-2.5 border-t border-slate-200 pt-2">
                                  <p className="text-xs font-semibold text-slate-500 mb-1">
                                    ראיות תומכות:
                                  </p>
                                  <ul className="list-disc list-inside space-y-0.5 text-xs text-slate-600">
                                    {alt.evidenceUsed.map((ev, eIdx) => (
                                      <li key={eIdx}>{ev}</li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">
                      לחץ על &quot;רענן ניתוח&quot; להפקת המלצה וחלופות עבור הדילמה.
                    </p>
                  )}
                </div>

                {/* 3. Manager Final Decision Form or Locked Summary */}
                <div className="px-4 py-4 sm:px-6">
                  {selectedTicket.status === 'pending_ori' ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        <Scale className="h-4 w-4 text-indigo-700" aria-hidden="true" />
                        <h3 className="text-[15px] font-bold text-[#173956]">החלטה</h3>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="ori-final-trade"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            בעל מקצוע סופי לניתוב
                          </label>
                          <select
                            id="ori-final-trade"
                            value={finalTrade}
                            onChange={(e) => setFinalTrade(e.target.value)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] text-[#102436] focus:border-indigo-600 focus:outline-none min-h-[42px]"
                          >
                            {TRADE_OPTIONS.map((t) => (
                              <option key={t} value={t}>
                                {t}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 flex flex-col justify-center">
                          <p className="text-xs text-slate-500">השוואה לתיעוד בקרה</p>
                          <p className="mt-0.5 text-sm text-[#102436]">
                            ראשונית: <strong>{selectedTicket.triage.proposedTrade ?? 'ללא'}</strong> ← סופי:{' '}
                            <strong className="text-indigo-800">{finalTrade}</strong>
                          </p>
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="ori-decision-reason"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          נימוק ההכרעה (נשמר ביומן הבקרה בלבד — אינו נחשף לדייר)
                        </label>
                        <textarea
                          id="ori-decision-reason"
                          rows={2}
                          value={decisionReason}
                          onChange={(e) => {
                            setDecisionReason(e.target.value);
                            if (decisionError) setDecisionError(null);
                          }}
                          placeholder="הזן את נימוק ההכרעה והראיות שעליהן התבססה..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] leading-relaxed text-[#102436] focus:border-indigo-600 focus:outline-none"
                        />
                        {decisionError && (
                          <p className="mt-1 text-xs font-semibold text-red-700">{decisionError}</p>
                        )}
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={handleApproveDecision}
                          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 cursor-pointer min-h-[42px]"
                        >
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                          <span>אישור הכרעה ועדכון דייר</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-sm font-bold text-emerald-900">
                          נותב בהצלחה וננעל ({selectedTicket.finalTrade})
                        </span>
                        {selectedTicket.decidedAt && (
                          <span className="font-mono-tabular text-xs text-emerald-800">
                            {formatHebrewDateTime(selectedTicket.decidedAt)}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[15px] text-slate-800">
                        <strong>נימוק:</strong> {selectedTicket.decisionReason}
                      </p>
                      <p className="mt-1 text-xs text-slate-600">
                        הצעה ראשונית: {selectedTicket.triage.proposedTrade ?? 'ללא'} · סופי:{' '}
                        {selectedTicket.finalTrade} · מאשר: {selectedTicket.decidedBy}
                      </p>
                    </div>
                  )}
                </div>

                {/* 4. Full Conversation, Grounded Summary/History, and Audit Log */}
                <div className="divide-y divide-slate-200 bg-[#F8FAFC] px-4 sm:px-6">
                  <details className="py-3.5 group" open>
                    <summary className="flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#173956]">
                      <span className="inline-flex items-center gap-2">
                        <FileText className="h-4 w-4 text-indigo-700 shrink-0" aria-hidden="true" />
                        <span>שיחה מלאה ({selectedTicket.messages.length} הודעות)</span>
                      </span>
                      <ChevronDown
                        className="h-4 w-4 text-slate-400 shrink-0 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="mt-3 space-y-2.5">
                      {selectedTicket.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-lg border px-3.5 py-2.5 ${
                            m.sender === 'tenant'
                              ? 'border-teal-200/80 bg-[#F0FAF8]'
                              : m.isEmergencyNotice
                                ? 'border-red-200 bg-red-50'
                                : m.kind === 'routing_update'
                                  ? 'border-emerald-200 bg-emerald-50/70'
                                  : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1 text-xs">
                            <span className="font-semibold text-[#173956]">
                              {m.sender === 'tenant'
                                ? selectedTicket.tenantName
                                : m.isEmergencyNotice
                                  ? 'מוקד חירום (הדמיה)'
                                  : m.kind === 'routing_update'
                                    ? 'עדכון ניתוב לדייר'
                                    : 'מערכת מיון'}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-500">
                              {formatHebrewDateTime(m.timestamp)}
                            </span>
                          </div>
                          {m.attachment && <MediaAttachmentView attachment={m.attachment} compact />}
                          <p className="whitespace-pre-line text-[15px] leading-relaxed text-[#102436]">
                            {m.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>

                  <details className="py-3.5 group">
                    <summary className="flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#173956]">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <History className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          דיווח הדייר והיסטוריית יחידה ({unitHistory.length} רלוונטיות)
                          {historySignalSummary ? ` · ${historySignalSummary}` : ''}
                        </span>
                      </span>
                      <ChevronDown
                        className="h-4 w-4 text-slate-400 shrink-0 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </summary>
                    <div className="mt-3 space-y-3 text-sm">
                      {selectedSummary && (
                        <div className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5">
                          <ul className="grid grid-cols-1 gap-1 text-xs text-slate-700 sm:grid-cols-2">
                            <li>
                              <strong className="text-[#173956]">נושא: </strong>
                              {selectedSummary.issue}
                            </li>
                            <li>
                              <strong className="text-[#173956]">מיקום: </strong>
                              {selectedSummary.location}
                            </li>
                            <li>
                              <strong className="text-[#173956]">תחילה / טריגר: </strong>
                              {selectedSummary.onset}
                            </li>
                            <li>
                              <strong className="text-[#173956]">מצב פעיל: </strong>
                              {selectedSummary.activeSeverity}
                            </li>
                          </ul>
                        </div>
                      )}

                      <div className="space-y-2">
                        <p className="text-xs font-semibold text-slate-500">
                          היסטוריית יחידה רלוונטית (לצוות בלבד — לא חשוף לדייר)
                        </p>
                        {unitHistory.length === 0 ? (
                          <p className="text-sm text-slate-600">אין רשומות רלוונטיות לתקלה זו.</p>
                        ) : (
                          unitHistory.map((h) => (
                            <div
                              key={h.id}
                              className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-[#173956]">{h.summary}</span>
                                <span className="text-xs text-indigo-700 whitespace-nowrap">
                                  {h.leaseLabel} · {h.dateLabel}
                                </span>
                              </div>
                              <p className="mt-0.5 text-xs text-slate-600">
                                בעל מקצוע: {h.trade} · {h.notes}
                              </p>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </details>

                  {selectedTicket.auditTrail.length > 0 && (
                    <details className="py-3.5 group">
                      <summary className="flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#173956]">
                        <span>יומן שינויים והחלטות ({selectedTicket.auditTrail.length})</span>
                        <ChevronDown
                          className="h-4 w-4 text-slate-400 shrink-0 transition-transform group-open:rotate-180"
                          aria-hidden="true"
                        />
                      </summary>
                      <div className="mt-3 space-y-1.5">
                        {selectedTicket.auditTrail.map((a) => (
                          <div
                            key={a.id}
                            className="flex items-start justify-between gap-2 text-xs text-slate-600"
                          >
                            <span>
                              <strong className="text-[#102436]">{a.actor}:</strong> {a.action}
                            </span>
                            <span className="font-mono-tabular text-slate-400 shrink-0">
                              {formatHebrewTime(a.timestamp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {subView === 'monthly' && (
        /* VIEW 2: FOCUSED VISUAL DASHBOARD (NO PII, NO TICKET LIST/TABLE) */
        <div className="space-y-4">
          {/* Period Selector & Summary Header */}
          <div className="rounded-xl border border-slate-200 border-t-4 border-t-indigo-600 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-[#173956]">
תמונת מצב
                </h2>
              </div>

              <div className="flex items-center gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />
                  <label htmlFor="monthly-period-select" className="text-xs font-semibold text-slate-700">
                    חודש / תקופה:
                  </label>
                  <select
                    id="monthly-period-select"
                    value={selectedPeriod}
                    onChange={(e) => setSelectedPeriod(e.target.value)}
                    className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-sm font-semibold text-indigo-950 focus:border-indigo-600 focus:outline-none min-h-[38px]"
                  >
                    {availableMonths.map((ym) => (
                      <option key={ym} value={ym}>
                        {formatHebrewYearMonth(ym)}
                      </option>
                    ))}
                    <option value="all">כל התקופה</option>
                  </select>
                </div>

              </div>
            </div>

            {/* 4 Honest KPI Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => {
                  setMonthlyFilter('all');
                  setSubView('reviews');
                }}
                className="rounded-lg border border-slate-200 bg-[#F8FAFC] p-3 text-right hover:border-indigo-300 transition-colors cursor-pointer group"
              >
                <p className="text-xs font-medium text-slate-500 group-hover:text-indigo-900">סה״כ פניות בתקופה</p>
                <p className="mt-1 text-2xl font-bold text-[#173956] tabular-nums">
                  {monthlyStats.total}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMonthlyFilter('routed');
                  setSubView('reviews');
                }}
                className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 text-right hover:border-emerald-400 transition-colors cursor-pointer group"
              >
                <p className="text-xs font-medium text-emerald-900">נותבו בתקופה</p>
                <p className="mt-1 text-2xl font-bold text-emerald-900 tabular-nums">
                  {monthlyStats.routedCount}
                </p>
                <p className="mt-0.5 text-[11px] text-emerald-800">
                  אוטומטי {monthlyStats.autoRoutedCount} · ידני {monthlyStats.manualRoutedCount} · חירום{' '}
                  {monthlyStats.emergencyCount}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMonthlyFilter('pending');
                  setSubView('reviews');
                }}
                className="rounded-lg border border-amber-200 bg-amber-50/60 p-3 text-right hover:border-amber-400 transition-colors cursor-pointer group"
              >
                <p className="text-xs font-medium text-amber-900">ממתינות לטיפול</p>
                <p className="mt-1 text-2xl font-bold text-amber-900 tabular-nums">
                  {monthlyStats.pendingCount}
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMonthlyFilter('errors');
                  setSubView('reviews');
                }}
                className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 text-right hover:border-indigo-400 transition-colors cursor-pointer group"
              >
                <p className="text-xs font-medium text-indigo-900">בקרת איכות (שגיאות / נבדקו)</p>
                {monthlyStats.quality.reviewedCount > 0 ? (
                  <p className="mt-1 text-lg font-bold text-indigo-950 tabular-nums">
                    {monthlyStats.quality.measuredErrorCases} / {monthlyStats.quality.reviewedCount} נבדקו
                  </p>
                ) : (
                  <p className="mt-1 text-sm font-bold text-indigo-950">אין נתוני בקרה עדיין</p>
                )}
                <p className="mt-0.5 text-[11px] text-indigo-800">
                  טרם נבדקו: {monthlyStats.quality.unreviewedCount}
                  {monthlyStats.quality.classificationReviewed > 0 &&
                    ` · סיווג שגוי: ${monthlyStats.quality.classificationIncorrect}/${monthlyStats.quality.classificationReviewed}`}
                  {monthlyStats.quality.routingReviewed > 0 &&
                    ` · ניתוב שגוי: ${monthlyStats.quality.routingIncorrect}/${monthlyStats.quality.routingReviewed}`}
                </p>
              </button>
            </div>

            {/* AI Recommendations Section */}
            <div className="rounded-xl border border-indigo-200 bg-linear-to-b from-indigo-50/50 to-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-100 pb-2.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-indigo-600" aria-hidden="true" />
                  <h3 className="text-sm font-bold text-indigo-950">
המלצות לתקופה
                  </h3>
                  {recommendationsResult && (
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-bold ${
                        recommendationsResult.source === 'gemini'
                          ? 'bg-purple-100 text-purple-900'
                          : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {recommendationsResult.source === 'gemini' ? 'Gemini AI' : 'גיבוי מקומי'}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleGenerateRecommendations}
                  disabled={isLoadingRecs}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50 cursor-pointer min-h-[34px] shadow-xs"
                >
                  {isLoadingRecs ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
<span>מנתח...</span>
                    </>
                  ) : recommendationsResult ? (
                    <>
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>רענן המלצות</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>הפקת המלצות AI</span>
                    </>
                  )}
                </button>
              </div>

              {isLoadingRecs ? (
                <div className="flex items-center justify-center py-6 gap-2 text-xs text-indigo-900">
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-600" aria-hidden="true" />
<span>מכין המלצות...</span>
                </div>
              ) : recommendationsResult ? (
                <div className="space-y-2.5">
                  {recommendationsResult.recommendations.length === 0 ? (
                    <p className="text-xs text-slate-600 py-2">
אין מספיק נתונים להמלצות בתקופה זו.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                      {recommendationsResult.recommendations.map((rec, i) => (
                        <div
                          key={i}
                          className="rounded-lg border border-indigo-100 bg-white p-3 shadow-xs space-y-1.5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h4 className="text-xs font-bold text-indigo-950 leading-snug">
                              {rec.title}
                            </h4>
                          </div>
                          <div className="inline-block rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-800 tabular-nums">
                            {rec.metricReference}
                          </div>
                          <p className="text-xs text-slate-700 leading-relaxed">
                            {rec.actionableRecommendation}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
null
              )}
            </div>

            {/* Visual Charts: 2 Donut Charts + 1 Horizontal Bar Chart */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {/* Category SVG Donut Chart */}
              <SvgDonutChart
title="סוגי תקלות"
                slices={categorySlices}
                total={monthlyStats.total}
                selectedKey={monthlyCategoryFilter}
                onSelectSlice={(slice) => {
                  setMonthlyCategoryFilter(slice.label);
                  setSubView('reviews');
                }}
              />

              {/* Routing Actor SVG Donut Chart */}
              <SvgDonutChart
title="גורם מנתב"
                slices={actorSlices}
                total={monthlyStats.total}
                selectedKey={monthlyActorFilter}
                onSelectSlice={(slice) => {
                  if (slice.key) {
                    setMonthlyActorFilter(slice.key as RoutingActorBucket);
                    setSubView('reviews');
                  }
                }}
              />

              {/* Final Trades Horizontal Bar Chart */}
              <div className="rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
<h3 className="text-sm font-bold text-[#173956]">ניתובים לפי בעל מקצוע</h3>
                    <span className="text-[11px] text-slate-500 tabular-nums">סה״כ נותבו: {monthlyStats.routedCount}</span>
                  </div>

                  {monthlyStats.byTrade.length === 0 ? (
                    <div className="flex items-center justify-center py-8 text-center text-xs text-slate-500">
                      טרם נותבו פניות בתקופה זו.
                    </div>
                  ) : (
                    <div className="space-y-2 ops-scroll max-h-36 overflow-y-auto">
                      {monthlyStats.byTrade.map((item) => {
                        const pct = Math.round((item.count / maxTradeCount) * 100);
                        const isActive = monthlyTradeFilter === item.label;
                        return (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() => {
                              setMonthlyTradeFilter((prev) =>
                                prev === item.label ? 'all' : item.label
                              );
                              setSubView('reviews');
                            }}
                            className={`w-full text-right rounded-md p-1.5 transition-colors cursor-pointer ${
                              isActive ? 'bg-teal-100/90 font-semibold' : 'hover:bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between text-xs mb-1">
                              <span className="font-medium text-[#102436] truncate">{item.label}</span>
                              <div className="flex items-center gap-1.5 tabular-nums">
                                <span className="font-bold text-[#0F766E]">{item.count}</span>
                                <span className="text-[11px] text-slate-400">
                                  ({monthlyStats.routedCount > 0 ? Math.round((item.count / monthlyStats.routedCount) * 100) : 0}%)
                                </span>
                              </div>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-[#0D9488] transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                
              </div>
            </div>

          </div>
        </div>
      )}

      {subView === 'reviews' && (
        /* VIEW 3: DRILLDOWN RECORDS & QUALITY REVIEW (SEPARATE TAB) */
        <div className="space-y-3">
          {/* Header for Reviews view */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSubView('monthly')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[32px]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                <span>חזרה לבקרה חודשית</span>
              </button>
              <h2 className="text-sm font-bold text-[#173956]">
                בדיקת ניתובים ובקרת איכות · {selectedPeriod === 'all' ? 'כל התקופה' : formatHebrewYearMonth(selectedPeriod)}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              <Calendar className="h-4 w-4 text-indigo-600 shrink-0" aria-hidden="true" />
              <select
                aria-label="בחר תקופה לבדיקה"
                value={selectedPeriod}
                onChange={(e) => setSelectedPeriod(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800 focus:border-indigo-600 focus:outline-none min-h-[32px]"
              >
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatHebrewYearMonth(ym)}
                  </option>
                ))}
                <option value="all">כל התקופה</option>
              </select>
            </div>
          </div>

          {/* Drilldown Filterable List + Read-Only Case Inspector & Quality Review */}
          <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white xl:flex-row">
            {/* List */}
            <aside className="w-full border-b border-slate-200 xl:w-96 xl:shrink-0 xl:border-b-0 xl:border-l">
              <div className="border-b border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-[#173956]">
                    רשימת פניות בתקופה ({drilldownFilteredList.length})
                  </span>
                  {hasActiveMonthlySubfilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setMonthlyFilter('all');
                        setMonthlyCategoryFilter('all');
                        setMonthlyTradeFilter('all');
                        setMonthlyActorFilter('all');
                      }}
                      className="text-xs font-semibold text-indigo-700 hover:underline cursor-pointer"
                    >
                      נקה סינון
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      { id: 'all', label: 'הכל' },
                      { id: 'routed', label: 'נותבו' },
                      { id: 'pending', label: 'ממתינות' },
                      { id: 'unreviewed', label: 'טרם נבדקו' },
                      { id: 'errors', label: 'סומנו כשגיאה' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setMonthlyFilter(tab.id)}
                      className={`rounded-md px-2 py-1 text-xs font-medium cursor-pointer ${
                        monthlyFilter === tab.id
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="ops-scroll max-h-[540px] overflow-y-auto divide-y divide-slate-100">
                {drilldownFilteredList.length === 0 ? (
                  <div className="p-6 text-center text-sm text-slate-500">
                    אין פניות התואמות לסינון הנוכחי.
                  </div>
                ) : (
                  drilldownFilteredList.map((t) => {
                    const isSelected = drilldownTicket?.id === t.id;
                    const qr = t.qualityReview;
                    const hasError =
                      qr &&
                      (qr.classificationVerdict === 'incorrect' || qr.routingVerdict === 'incorrect');
                    const isReviewed =
                      qr &&
                      (qr.classificationVerdict !== 'unreviewed' ||
                        qr.routingVerdict !== 'unreviewed');

                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setDrilldownTicketId(t.id)}
                        className={`w-full text-right px-4 py-3 transition-colors cursor-pointer hover:bg-slate-50 ${
                          isSelected ? 'bg-indigo-50/70 border-r-4 border-r-indigo-600' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono-tabular text-xs font-bold text-indigo-950">
                            #{t.id}
                          </span>
                          <span className="text-[11px] text-slate-500 tabular-nums">
                            {formatHebrewDateTime(getTicketAttributionIso(t))}
                          </span>
                        </div>
                        <p className="mt-1 text-sm font-semibold text-[#102436] line-clamp-1">
                          {t.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-600 truncate">
                          {t.tenantName} · {t.unitAddress} · {t.triage.category}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                          <StatusPill ticket={t} audience="staff" compact />
                          {isTicketRoutedStatus(t.status) && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                hasError
                                  ? 'bg-red-50 text-red-800 border border-red-200'
                                  : isReviewed
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {hasError ? 'בקרה: סומנה שגיאה' : isReviewed ? 'בקרה: נבדק' : 'טרם נבדק'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Read-Only Full Case View + Quality Review Form */}
            <section className="flex-1 min-w-0 p-4 sm:p-5 space-y-4">
              {!drilldownTicket ? (
                <p className="text-sm text-slate-500">בחר פנייה מהרשימה לצפייה מלאה.</p>
              ) : (
                <>
                  {/* Case Header & Routing Comparison */}
                  <div className="border-b border-slate-200 pb-3 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-tabular text-sm font-bold text-indigo-950">
                        #{drilldownTicket.id}
                      </span>
                      <StatusPill ticket={drilldownTicket} audience="staff" />
                      <UrgencyPill urgency={drilldownTicket.triage.urgency} />
                      <span className="text-xs font-medium text-slate-600">
                        {drilldownTicket.triage.category}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold text-[#173956]">{drilldownTicket.title}</h3>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>{drilldownTicket.tenantName}</span>
                      <span>{drilldownTicket.unitAddress}</span>
                      <span>נפתחה: {formatHebrewDateTime(drilldownTicket.createdAt)}</span>
                      {(drilldownTicket.routedAt ?? drilldownTicket.decidedAt) && (
                        <span>
                          נותבה: {formatHebrewDateTime((drilldownTicket.routedAt ?? drilldownTicket.decidedAt)!)}
                        </span>
                      )}
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-xs text-slate-700 flex flex-wrap gap-x-5 gap-y-1">
                      <span>
                        הצעה ראשונית: <strong>{drilldownTicket.triage.proposedTrade ?? 'ללא'}</strong>
                      </span>
                      <span>
                        ניתוב בפועל:{' '}
                        <strong className="text-indigo-900">
                          {drilldownTicket.finalTrade ?? 'טרם נותב'}
                        </strong>
                      </span>
                      {drilldownTicket.decidedBy && (
                        <span>
                          גורם מחליט: <strong>{drilldownTicket.decidedBy}</strong>
                        </span>
                      )}
                    </div>
                    {drilldownTicket.danaNote && (
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-[#102436]">
                        <strong className="text-indigo-900">הערת דנה: </strong>
                        {drilldownTicket.danaNote}
                      </div>
                    )}
                    {drilldownTicket.decisionReason && (
                      <p className="text-xs text-slate-700">
                        <strong className="text-[#173956]">נימוק החלטה: </strong>
                        {drilldownTicket.decisionReason}
                      </p>
                    )}
                  </div>

                  {/* Quality Oversight Review (only for routed tickets) */}
                  {isTicketRoutedStatus(drilldownTicket.status) && (
                    <div className="rounded-lg border border-indigo-200 bg-indigo-50/40 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                          <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
                          <span>בקרת איכות מנהל (פנימית בלבד · שינוי המלצה אינו נחשב שגיאה)</span>
                        </div>
                        {drilldownTicket.qualityReview?.reviewedAt && (
                          <span className="text-[11px] text-indigo-700">
                            עודכן: {formatHebrewDateTime(drilldownTicket.qualityReview.reviewedAt)}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label
                            htmlFor="qa-classification-verdict"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            בדיקת סיווג קטגוריה
                          </label>
                          <select
                            id="qa-classification-verdict"
                            value={reviewClassVerdict}
                            onChange={(e) => setReviewClassVerdict(e.target.value as ReviewVerdict)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-[#102436]"
                          >
                            <option value="unreviewed">לא נבדק</option>
                            <option value="correct">תקין</option>
                            <option value="incorrect">שגוי</option>
                          </select>
                        </div>

                        <div>
                          <label
                            htmlFor="qa-routing-verdict"
                            className="block text-xs font-semibold text-slate-700 mb-1"
                          >
                            בדיקת ניתוב בעל מקצוע
                          </label>
                          <select
                            id="qa-routing-verdict"
                            value={reviewRouteVerdict}
                            onChange={(e) => setReviewRouteVerdict(e.target.value as ReviewVerdict)}
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-[#102436]"
                          >
                            <option value="unreviewed">לא נבדק</option>
                            <option value="correct">תקין</option>
                            <option value="incorrect">שגוי</option>
                          </select>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                          type="text"
                          value={reviewNote}
                          onChange={(e) => setReviewNote(e.target.value)}
                          aria-label="הערת בקרת איכות פנימית"
                          placeholder="הערת בקרה פנימית (אופציונלי)..."
                          className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-[#102436]"
                        />
                        <button
                          type="button"
                          onClick={handleSaveQualityReview}
                          className="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 cursor-pointer min-h-[36px] whitespace-nowrap"
                        >
                          שמור בקרת איכות
                        </button>
                      </div>
                      {reviewSavedNotice && (
                        <p className="text-xs font-semibold text-emerald-800">{reviewSavedNotice}</p>
                      )}
                    </div>
                  )}

                  {/* Grounded Summary + Conversation + History + Audit */}
                  {drilldownSummary && (
                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <h4 className="text-xs font-bold text-[#173956] mb-1.5">תמצית השיחה</h4>
                      <ul className="grid grid-cols-1 gap-1 text-xs text-slate-700 sm:grid-cols-2">
                        <li>
                          <strong className="text-[#173956]">נושא: </strong>
                          {drilldownSummary.issue}
                        </li>
                        <li>
                          <strong className="text-[#173956]">מיקום: </strong>
                          {drilldownSummary.location}
                        </li>
                        <li>
                          <strong className="text-[#173956]">תחילה / טריגר: </strong>
                          {drilldownSummary.onset}
                        </li>
                        <li>
                          <strong className="text-[#173956]">מצב פעיל: </strong>
                          {drilldownSummary.activeSeverity}
                        </li>
                      </ul>
                    </div>
                  )}

                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-[#173956]">
                      שיחה מלאה ({drilldownTicket.messages.length} הודעות)
                    </h4>
                    <div className="ops-scroll max-h-[280px] overflow-y-auto space-y-2">
                      {drilldownTicket.messages.map((m) => (
                        <div
                          key={m.id}
                          className={`rounded-lg border px-3 py-2 text-sm ${
                            m.sender === 'tenant'
                              ? 'border-teal-200/80 bg-[#F0FAF8]'
                              : m.isEmergencyNotice
                                ? 'border-red-200 bg-red-50'
                                : 'border-slate-200 bg-[#F8FAFC]'
                          }`}
                        >
                          <div className="flex justify-between text-[11px] text-slate-500 mb-0.5">
                            <span className="font-semibold text-[#173956]">
                              {m.sender === 'tenant'
                                ? drilldownTicket.tenantName
                                : m.isEmergencyNotice
                                  ? 'מוקד חירום'
                                  : 'מערכת'}
                            </span>
                            <span className="font-mono-tabular">
                              {formatHebrewDateTime(m.timestamp)}
                            </span>
                          </div>
                          {m.attachment && <MediaAttachmentView attachment={m.attachment} compact />}
                          <p className="whitespace-pre-line text-sm text-[#102436]">{m.text}</p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {drilldownHistory.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className="text-xs font-bold text-[#173956]">היסטוריית יחידה רלוונטית</h4>
                      {drilldownHistory.map((h) => (
                        <div
                          key={h.id}
                          className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2 text-xs"
                        >
                          <span className="font-semibold text-[#173956]">{h.summary}</span> ·{' '}
                          <span className="text-indigo-800">
                            {h.leaseLabel} ({h.dateLabel})
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {drilldownTicket.auditTrail.length > 0 && (
                    <details className="group">
                      <summary className="flex items-center justify-between cursor-pointer list-none text-xs font-bold text-[#173956]">
                        <span>יומן פעולות ({drilldownTicket.auditTrail.length})</span>
                        <ChevronDown className="h-4 w-4 text-slate-400 group-open:rotate-180" />
                      </summary>
                      <div className="mt-2 space-y-1">
                        {drilldownTicket.auditTrail.map((a) => (
                          <div
                            key={a.id}
                            className="flex justify-between gap-2 text-xs text-slate-600"
                          >
                            <span>
                              <strong className="text-[#102436]">{a.actor}:</strong> {a.action}
                            </span>
                            <span className="font-mono-tabular text-slate-400 shrink-0">
                              {formatHebrewDateTime(a.timestamp)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
                </>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
