import {
  AlertOctagon,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  History,
  ListFilter,
  MapPin,
  MessageSquareText,
  Search,
  Send,
  Sparkles,
  User,
  Wrench,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  buildCurrentConversationSummary,
  getRelevantPropertyHistory,
  routeTicketWithTenantNotification,
  sanitizeLiteralExtractedFacts,
  transitionTicketStatus,
} from '../lib/policy.ts';
import { formatHebrewDateTime, formatHebrewTime } from '../lib/storage.ts';
import {
  TRADE_OPTIONS,
  type PropertyHistoryRecord,
  type Ticket,
  type TicketStatus,
} from '../types/triage.ts';
import { MediaAttachmentView } from './MediaAttachmentView.tsx';
import { StatusPill, UrgencyPill } from './StatusPill.tsx';

interface DanaViewProps {
  tickets: Ticket[];
  propertyHistory: PropertyHistoryRecord[];
  onUpdateTicket: (ticket: Ticket) => void;
}

type FilterTab =
  | 'all'
  | 'pending_dana'
  | 'approved_dispatch'
  | 'pending_ori'
  | 'auto_routed'
  | 'emergency_escalated';

function getTicketRowStatusStyle(status: TicketStatus, isSelected: boolean): string {
  switch (status) {
    case 'pending_dana':
      return isSelected
        ? 'bg-amber-100/95 border-r-4 border-r-amber-600 ring-2 ring-amber-400'
        : 'bg-amber-50/80 border-r-4 border-r-amber-500 hover:bg-amber-100/70';
    case 'pending_ori':
      return isSelected
        ? 'bg-indigo-100/95 border-r-4 border-r-indigo-700 ring-2 ring-indigo-400'
        : 'bg-indigo-50/80 border-r-4 border-r-indigo-600 hover:bg-indigo-100/70';
    case 'approved_dispatch':
      return isSelected
        ? 'bg-emerald-100/95 border-r-4 border-r-emerald-700 ring-2 ring-emerald-400'
        : 'bg-emerald-50/80 border-r-4 border-r-emerald-600 hover:bg-emerald-100/70';
    case 'auto_routed':
      return isSelected
        ? 'bg-teal-100/95 border-r-4 border-r-teal-700 ring-2 ring-teal-400'
        : 'bg-teal-50/80 border-r-4 border-r-teal-600 hover:bg-teal-100/70';
    case 'emergency_escalated':
      return isSelected
        ? 'bg-red-100 border-r-4 border-r-red-700 ring-2 ring-red-400'
        : 'bg-red-50/90 border-r-4 border-r-red-600 hover:bg-red-100/80';
    case 'needs_clarification':
    default:
      return isSelected
        ? 'bg-slate-100 border-r-4 border-r-slate-500 ring-2 ring-slate-400'
        : 'bg-slate-50/80 border-r-4 border-r-slate-400 hover:bg-slate-100/60';
  }
}

export function DanaView({ tickets, propertyHistory, onUpdateTicket }: DanaViewProps) {
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<number>(() => {
    const firstPending = tickets.find((t) => t.status === 'pending_dana');
    return firstPending?.id ?? tickets[0]?.id ?? 1042;
  });

  const [narrowPanel, setNarrowPanel] = useState<'detail' | 'queue'>('detail');
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [activeAction, setActiveAction] = useState<'route' | 'ori' | null>(null);
  const [selectedTrade, setSelectedTrade] = useState<string>('אינסטלטור');
  const [routingNote, setRoutingNote] = useState('');
  const [dilemmaNote, setDilemmaNote] = useState('');
  const [dilemmaError, setDilemmaError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const sortedTickets = [...tickets].sort((a, b) => {
    const rank = (s: TicketStatus) => {
      if (s === 'emergency_escalated') return 0;
      if (s === 'pending_dana') return 1;
      if (s === 'pending_ori') return 2;
      if (s === 'needs_clarification') return 3;
      if (s === 'auto_routed') return 4;
      return 5;
    };
    const rDiff = rank(a.status) - rank(b.status);
    if (rDiff !== 0) return rDiff;
    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });

  const filterCounts: Record<FilterTab, number> = {
    all: tickets.length,
    pending_dana: tickets.filter((t) => t.status === 'pending_dana').length,
    approved_dispatch: tickets.filter((t) => t.status === 'approved_dispatch').length,
    pending_ori: tickets.filter((t) => t.status === 'pending_ori').length,
    auto_routed: tickets.filter((t) => t.status === 'auto_routed').length,
    emergency_escalated: tickets.filter((t) => t.status === 'emergency_escalated').length,
  };

  const filteredTickets = sortedTickets.filter((t) => {
    if (filterTab !== 'all' && t.status !== filterTab) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        String(t.id).includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.tenantName.toLowerCase().includes(q) ||
        t.unitAddress.toLowerCase().includes(q) ||
        t.triage.category.toLowerCase().includes(q) ||
        (t.finalTrade?.toLowerCase().includes(q) ?? false)
      );
    }
    return true;
  });

  // Always keep selectedId open even if its status changed out of the active filter tab
  const selectedTicket =
    tickets.find((t) => t.id === selectedId) ?? filteredTickets[0] ?? null;

  useEffect(() => {
    if (selectedTicket) {
      setSelectedTrade(selectedTicket.finalTrade ?? selectedTicket.triage.proposedTrade ?? 'אינסטלטור');
      setRoutingNote('');
      setDilemmaNote('');
      setDilemmaError(null);
      setActionSuccess(null);
      setActiveAction(null);
      setTranscriptOpen(false);
    }
  }, [selectedTicket?.id]);

  const selectedTenantTexts = selectedTicket
    ? selectedTicket.messages.filter((m) => m.sender === 'tenant').map((m) => m.text)
    : [];
  const selectedCombinedText = selectedTenantTexts.join('\n');
  const literalFacts = selectedTicket
    ? sanitizeLiteralExtractedFacts(selectedTicket.intakeFacts ?? {}, selectedTenantTexts)
    : null;
  const conversationSummary = selectedTicket
    ? buildCurrentConversationSummary(selectedTicket)
    : null;

  const unitHistory = selectedTicket
    ? getRelevantPropertyHistory(
        {
          unitId: selectedTicket.unitId,
          category: selectedTicket.triage.category,
          combinedText: selectedCombinedText,
          location: literalFacts?.location ?? null,
        },
        propertyHistory
      )
    : [];

  const handleConfirmRouting = () => {
    if (!selectedTicket || selectedTicket.status !== 'pending_dana') return;
    const reasonText =
      routingNote.trim() ||
      `נותב בהצלחה על ידי דנה אל ${selectedTrade} (הצעה ראשונית: ${selectedTicket.triage.proposedTrade ?? 'ללא'}).`;

    const updated = routeTicketWithTenantNotification(selectedTicket, {
      actor: 'דנה · ניהול פניות',
      finalTrade: selectedTrade,
      decisionReason: reasonText,
    });
    onUpdateTicket(updated);
    setActiveAction(null);
    setActionSuccess(
      `פנייה #${updated.id} נותבה בהצלחה אל ${selectedTrade}. הודעת עדכון נשלחה לצ׳אט הדייר בהדמיה (לא הוזמן ביקור).`
    );
  };

  const handleEscalateToOri = () => {
    if (!selectedTicket || selectedTicket.status !== 'pending_dana') return;
    const trimmedDilemma = dilemmaNote.trim();
    if (trimmedDilemma.length < 5) {
      setDilemmaError('חובה להזין תיאור ברור של ההתלבטות הפנימית לפני העברה לאורי.');
      return;
    }
    setDilemmaError(null);

    const updated = transitionTicketStatus(
      selectedTicket,
      'pending_ori',
      {
        actor: 'דנה · ניהול פניות',
        action: 'העברה לניהול חריגים (אורי)',
        initialSuggestion: selectedTicket.triage.proposedTrade,
        finalTrade: null,
        note: trimmedDilemma,
      },
      {
        danaNote: trimmedDilemma,
        danaEscalatedAt: new Date().toISOString(),
      }
    );
    onUpdateTicket(updated);
    setDilemmaNote('');
    setActiveAction(null);
    setActionSuccess(`פנייה #${updated.id} הועברה לתור החריגים של אורי עם הערת הדילמה.`);
  };

  const mediaFindingsText = selectedTicket?.intakeFacts?.mediaFindings?.trim() || null;

  const historySignalSummary =
    unitHistory.length > 0
      ? unitHistory[0].summary
      : selectedTicket?.triage.staffRiskFlags?.length
        ? selectedTicket.triage.staffRiskFlags[0]
        : null;

  const filterChips: Array<{
    id: FilterTab;
    label: string;
    inactiveCls: string;
    activeCls: string;
  }> = [
    {
      id: 'all',
      label: 'הכל',
      inactiveCls: 'border-slate-300 bg-slate-50 text-[#173956] hover:bg-slate-100',
      activeCls: 'border-[#173956] bg-[#173956] text-white',
    },
    {
      id: 'pending_dana',
      label: 'לבדיקת דנה',
      inactiveCls: 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100/80',
      activeCls: 'border-amber-700 bg-amber-700 text-white',
    },
    {
      id: 'approved_dispatch',
      label: 'נותב בהצלחה',
      inactiveCls: 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100/80',
      activeCls: 'border-emerald-700 bg-emerald-700 text-white',
    },
    {
      id: 'pending_ori',
      label: 'אצל אורי',
      inactiveCls: 'border-indigo-300 bg-indigo-50 text-indigo-900 hover:bg-indigo-100/80',
      activeCls: 'border-indigo-700 bg-indigo-600 text-white',
    },
    {
      id: 'auto_routed',
      label: 'נותב אוטומטית',
      inactiveCls: 'border-teal-300 bg-teal-50 text-teal-900 hover:bg-teal-100/80',
      activeCls: 'border-[#0F766E] bg-[#0D9488] text-white',
    },
    {
      id: 'emergency_escalated',
      label: 'חירום',
      inactiveCls: 'border-red-300 bg-red-50 text-red-900 hover:bg-red-100/80',
      activeCls: 'border-red-700 bg-red-700 text-white',
    },
  ];

  return (
    <div className="mx-auto max-w-[1380px] px-2.5 py-2.5 sm:px-6 sm:py-4">
      <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 border-t-4 border-t-[#0D9488] bg-white xl:flex-row xl:min-h-[calc(100vh-132px)]">
        {/* Queue Column */}
        <aside
          aria-label="רשימת פניות"
          className={`w-full flex-col border-slate-200 bg-white xl:w-84 xl:shrink-0 xl:border-l xl:max-h-[calc(100vh-132px)] ${
            narrowPanel === 'queue' ? 'flex' : 'hidden xl:flex'
          }`}
        >
          <div className="border-b border-slate-200 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="inline-flex h-2.5 w-2.5 rounded-full bg-[#0D9488]" aria-hidden="true" />
                <span className="text-xs font-bold text-[#0F766E]">עמדת דנה · ניהול פניות</span>
              </div>
              <button
                type="button"
                onClick={() => setNarrowPanel('detail')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-[#173956] hover:bg-slate-50 xl:hidden cursor-pointer min-h-[34px]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                <span>חזרה לפנייה</span>
              </button>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label="חיפוש מספר פנייה או דירה"
                placeholder="חיפוש מספר פנייה, דירה, בעל מקצוע..."
                className="w-full rounded-lg border border-slate-300 bg-white pr-9 pl-3 py-2 text-sm text-[#102436] placeholder:text-slate-400 focus:border-[#0D9488] focus:outline-none min-h-[40px]"
              />
            </div>

            {/* Colored Semantic Filter Chips with Counts */}
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="סינון פניות לפי סטטוס">
              {filterChips.map((chip) => {
                const isActive = filterTab === chip.id;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => setFilterTab(chip.id)}
                    aria-pressed={isActive}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer min-h-[30px] ${
                      isActive ? chip.activeCls : chip.inactiveCls
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span className="font-mono-tabular text-[11px] opacity-90">
                      ({filterCounts[chip.id]})
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="ops-scroll flex-1 overflow-y-auto divide-y divide-slate-100">
            {filteredTickets.length === 0 ? (
              <div className="p-6 text-center text-sm text-slate-500">
                לא נמצאו פניות תואמות לסינון.
              </div>
            ) : (
              filteredTickets.map((t) => {
                const isSelected = selectedTicket?.id === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedId(t.id);
                      setNarrowPanel('detail');
                    }}
                    className={`w-full text-right px-4 py-3 transition-colors cursor-pointer ${getTicketRowStatusStyle(
                      t.status,
                      isSelected
                    )}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono-tabular text-xs font-bold text-[#173956]">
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

                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5">
                      <StatusPill ticket={t} audience="staff" compact />
                      {t.finalTrade && (
                        <span className="text-[11px] font-semibold text-[#0F766E] truncate">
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

        {/* Detail Workspace */}
        <section
          aria-label="פרטי פנייה וניתוב"
          className={`flex-1 min-w-0 flex-col bg-white ${
            narrowPanel === 'detail' ? 'flex' : 'hidden xl:flex'
          }`}
        >
          {!selectedTicket ? (
            <div className="p-8 text-center text-[15px] text-slate-500">
              בחר פנייה מהרשימה לצפייה בפרטים ובפעולות הניתוב.
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {/* Ticket Header */}
              <div className="px-4 py-4 sm:px-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <span className="font-mono-tabular text-sm font-bold text-[#173956]">
                        #{selectedTicket.id}
                      </span>
                      <StatusPill ticket={selectedTicket} audience="staff" />
                      <UrgencyPill urgency={selectedTicket.triage.urgency} />
                      <span className="text-xs font-medium text-slate-600">
                        {selectedTicket.triage.category}
                      </span>
                      {selectedTicket.triage.usedFallback ? (
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-800">
                          <AlertOctagon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            מקור: גיבוי מקומי
                            {selectedTicket.triage.fallbackReason
                              ? ` (${selectedTicket.triage.fallbackReason})`
                              : ''}
                          </span>
                        </span>
                      ) : selectedTicket.triage.source === 'emergency_rule' ? (
                        <span className="text-xs font-semibold text-red-700">
                          מקור: מנגנון חירום מיידי
                        </span>
                      ) : selectedTicket.triage.source === 'seed_demo' ? (
                        <span className="text-xs text-slate-600">מקור: נתוני דוגמה</span>
                      ) : (
                        <span className="text-xs font-medium text-[#0F766E]">מקור: Gemini</span>
                      )}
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
                        <MapPin className="h-3.5 w-3.5 text-[#0D9488]" aria-hidden="true" />
                        {selectedTicket.unitAddress}
                      </span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                        {formatHebrewDateTime(selectedTicket.createdAt)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setNarrowPanel('queue')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-[#173956] hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer xl:hidden min-h-[40px]"
                  >
                    <ListFilter className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
                    <span>רשימת פניות ({filteredTickets.length})</span>
                  </button>
                </div>

                {actionSuccess && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-900">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                      <span>{actionSuccess}</span>
                    </div>
                    {selectedTicket.status === 'approved_dispatch' && filterTab !== 'approved_dispatch' && (
                      <button
                        type="button"
                        onClick={() => setFilterTab('approved_dispatch')}
                        className="rounded-md border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 cursor-pointer"
                      >
                        הצג רשימת נותב בהצלחה ({filterCounts.approved_dispatch})
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Top Section: Grounded Current-Conversation Bullet Summary + Separate Routing/Action Bar */}
              <div className="bg-[#F8FAFC] px-4 py-4 sm:px-6 space-y-3.5">
                {/* Uniform Grounded 5-Bullet Summary from Current Conversation Only */}
                {conversationSummary && (
                  <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                    <h3 className="text-xs font-bold text-[#0F766E] mb-2">
                      תמצית השיחה הנוכחית
                    </h3>
                    <ul className="grid grid-cols-1 gap-1.5 text-sm text-[#102436] sm:grid-cols-2">
                      <li>
                        <span className="font-semibold text-[#173956]">נושא התקלה: </span>
                        <span>{conversationSummary.issue}</span>
                      </li>
                      <li>
                        <span className="font-semibold text-[#173956]">מיקום: </span>
                        <span>{conversationSummary.location}</span>
                      </li>
                      <li>
                        <span className="font-semibold text-[#173956]">תחילת התקלה / טריגר: </span>
                        <span>{conversationSummary.onset}</span>
                      </li>
                      <li>
                        <span className="font-semibold text-[#173956]">חומרה / מצב פעיל: </span>
                        <span>{conversationSummary.activeSeverity}</span>
                      </li>
                      <li className="sm:col-span-2">
                        <span className="font-semibold text-[#173956]">מידע חסר רלוונטי: </span>
                        <span>{conversationSummary.missingInfo}</span>
                      </li>
                    </ul>
                  </div>
                )}

                {/* Separate AI / Policy Recommendation + Primary Routing / Transfer Actions */}
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div className="space-y-1.5 min-w-0 flex-1 rounded-lg border border-teal-200/70 bg-[#F0FAF8] px-4 py-3">
                    <div className="flex items-center gap-1.5 text-xs font-bold text-[#0F766E]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>המלצת מיון וניתוב</span>
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[15px]">
                      <span>
                        <span className="text-xs font-semibold text-slate-600">בעל מקצוע מוצע: </span>
                        <strong className="font-bold text-[#173956]">
                          {selectedTicket.triage.proposedTrade ?? 'נדרש שיקול דעת'}
                        </strong>
                      </span>
                      {selectedTicket.finalTrade && (
                        <span>
                          <span className="text-xs font-semibold text-slate-600">ניתוב סופי: </span>
                          <strong className="font-bold text-emerald-800">
                            {selectedTicket.finalTrade}
                          </strong>
                        </span>
                      )}
                      {selectedTicket.decidedBy && (
                        <span className="text-xs text-slate-600">
                          ({selectedTicket.decidedBy}
                          {selectedTicket.decidedAt
                            ? ` · ${formatHebrewDateTime(selectedTicket.decidedAt)}`
                            : ''}
                          )
                        </span>
                      )}
                    </div>

                    {selectedTicket.triage.reason && (
                      <p className="text-sm leading-relaxed text-[#102436]">
                        {selectedTicket.triage.reason}
                      </p>
                    )}

                    {selectedTicket.triage.escalationReason && (
                      <p className="text-xs text-slate-700">
                        <span className="font-semibold text-[#173956]">סיבת בחינה / הסלמה: </span>
                        {selectedTicket.triage.escalationReason}
                      </p>
                    )}

                    {selectedTicket.decisionReason && (
                      <p className="text-xs text-emerald-900">
                        <span className="font-semibold">נימוק החלטת ניתוב: </span>
                        {selectedTicket.decisionReason}
                      </p>
                    )}
                  </div>

                  {/* Primary & Secondary Action Buttons Immediately Visible */}
                  {selectedTicket.status === 'pending_dana' && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setActiveAction((prev) => (prev === 'route' ? null : 'route'))
                        }
                        aria-expanded={activeAction === 'route'}
                        className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[42px] ${
                          activeAction === 'route'
                            ? 'bg-[#0F766E] text-white'
                            : 'bg-[#0D9488] text-white hover:bg-[#0F766E]'
                        }`}
                      >
                        <Wrench className="h-4 w-4" aria-hidden="true" />
                        <span>אישור וניתוב</span>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setActiveAction((prev) => (prev === 'ori' ? null : 'ori'))
                        }
                        aria-expanded={activeAction === 'ori'}
                        className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[42px] ${
                          activeAction === 'ori'
                            ? 'border-indigo-700 bg-indigo-600 text-white'
                            : 'border-indigo-300 bg-white text-indigo-800 hover:bg-indigo-50'
                        }`}
                      >
                        <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
                        <span>העברה לאורי</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Prominent Separate Internal Note to Ori (visible after transfer for both Dana & Ori) */}
                {selectedTicket.danaNote && (
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-900">
                        <MessageSquareText className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>הערה פנימית לאורי (מאת דנה — לצוות בלבד)</span>
                      </span>
                      {selectedTicket.danaEscalatedAt && (
                        <span className="font-mono-tabular text-xs text-indigo-700">
                          {formatHebrewDateTime(selectedTicket.danaEscalatedAt)}
                        </span>
                      )}
                    </div>
                    <p className="text-[15px] leading-relaxed text-[#102436]">
                      {selectedTicket.danaNote}
                    </p>
                  </div>
                )}

                {/* Inline Focused Action Form (Revealed on Demand) */}
                {selectedTicket.status === 'pending_dana' && activeAction === 'route' && (
                  <div className="rounded-lg border border-teal-200 bg-white p-4 space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label
                          htmlFor="dana-trade-select"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          בעל מקצוע סופי לניתוב
                        </label>
                        <select
                          id="dana-trade-select"
                          value={selectedTrade}
                          onChange={(e) => setSelectedTrade(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] text-[#102436] focus:border-[#0D9488] focus:outline-none min-h-[42px]"
                        >
                          {TRADE_OPTIONS.map((trade) => (
                            <option key={trade} value={trade}>
                              {trade}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          htmlFor="dana-routing-note"
                          className="block text-xs font-semibold text-slate-700 mb-1"
                        >
                          הערת ניתוב פנימית (אופציונלי — לא נחשף לדייר)
                        </label>
                        <input
                          id="dana-routing-note"
                          type="text"
                          value={routingNote}
                          onChange={(e) => setRoutingNote(e.target.value)}
                          placeholder="למשל: אומת מול פרטי הדירה"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] text-[#102436] focus:border-[#0D9488] focus:outline-none min-h-[42px]"
                        />
                      </div>
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveAction(null)}
                        className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[40px]"
                      >
                        ביטול
                      </button>
                      <button
                        type="button"
                        onClick={handleConfirmRouting}
                        className="inline-flex items-center gap-2 rounded-lg bg-[#0D9488] px-4 py-2 text-sm font-semibold text-white hover:bg-[#0F766E] cursor-pointer min-h-[40px]"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>אישור וניתוב בהצלחה</span>
                      </button>
                    </div>
                  </div>
                )}

                {selectedTicket.status === 'pending_dana' && activeAction === 'ori' && (
                  <div className="rounded-lg border border-indigo-200 bg-white p-4 space-y-3">
                    <div>
                      <label
                        htmlFor="dana-dilemma-textarea"
                        className="block text-xs font-semibold text-indigo-900 mb-1"
                      >
                        ניסוח הדילמה הפנימית לאורי (חובה — לא נחשף לדייר)
                      </label>
                      <textarea
                        id="dana-dilemma-textarea"
                        rows={3}
                        value={dilemmaNote}
                        onChange={(e) => {
                          setDilemmaNote(e.target.value);
                          if (dilemmaError) setDilemmaError(null);
                        }}
                        placeholder="תארי בקצרה את ההתלבטות המקצועית או הסתירה בין הנתונים..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-[15px] leading-relaxed text-[#102436] placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none"
                      />
                      {dilemmaError && (
                        <p className="mt-1 text-xs font-semibold text-red-700">{dilemmaError}</p>
                      )}
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveAction(null)}
                        className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[40px]"
                      >
                        ביטול
                      </button>
                      <button
                        type="button"
                        onClick={handleEscalateToOri}
                        className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700 cursor-pointer min-h-[40px]"
                      >
                        <Send className="h-4 w-4" aria-hidden="true" />
                        <span>שליחה לאורי</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Side-by-Side on Desktop (lg+), Stacked on Mobile: Collapsible WhatsApp Conversation + Staff History & Audit */}
              <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-y-0 lg:divide-x lg:divide-x-reverse">
                {/* Collapsible WhatsApp Transcript (collapsed by default behind button שיחת WhatsApp with message count) */}
                <div className="lg:col-span-7 p-4 sm:p-5 flex flex-col space-y-3">
                  <button
                    type="button"
                    onClick={() => setTranscriptOpen((prev) => !prev)}
                    aria-expanded={transcriptOpen}
                    className="flex items-center justify-between w-full rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-[#173956] hover:bg-slate-50 transition-colors cursor-pointer shadow-xs min-h-[42px]"
                  >
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-[#0D9488]" aria-hidden="true" />
                      <span>שיחת WhatsApp ({selectedTicket.messages.length} הודעות)</span>
                    </div>
                    <ChevronDown
                      className={`h-4 w-4 text-slate-400 transition-transform ${
                        transcriptOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>

                  {transcriptOpen ? (
                    <div className="ops-scroll max-h-[480px] overflow-y-auto space-y-2.5 pl-1 rounded-lg border border-slate-200 bg-[#F8FAFC] p-3.5">
                      {selectedTicket.messages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`rounded-lg border px-3.5 py-2.5 ${
                            msg.sender === 'tenant'
                              ? 'border-teal-200/80 bg-[#F0FAF8]'
                              : msg.isEmergencyNotice
                                ? 'border-red-200 bg-red-50'
                                : msg.kind === 'routing_update'
                                  ? 'border-emerald-200 bg-emerald-50/70'
                                  : 'border-slate-200 bg-white'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 mb-1 text-xs">
                            <span className="font-semibold text-[#173956]">
                              {msg.sender === 'tenant'
                                ? selectedTicket.tenantName
                                : msg.isEmergencyNotice
                                  ? 'מוקד חירום (הדמיה)'
                                  : msg.kind === 'routing_update'
                                    ? 'עדכון ניתוב לדייר'
                                    : 'מערכת מיון'}
                            </span>
                            <span className="font-mono-tabular text-[11px] text-slate-500">
                              {formatHebrewDateTime(msg.timestamp)}
                            </span>
                          </div>
                          {msg.attachment && <MediaAttachmentView attachment={msg.attachment} />}
                          <p className="whitespace-pre-line text-[15px] leading-relaxed text-[#102436]">
                            {msg.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="rounded-lg border border-dashed border-slate-200 bg-[#F8FAFC] p-3 text-center">
                      <p className="text-xs text-slate-500">
                        שיחת ה-WhatsApp מקופלת כברירת מחדל. לחץ על הכפתור לפתיחת ההודעות והמדיה.
                      </p>
                    </div>
                  )}
                </div>

                {/* Staff-Only Disclosures: Media Findings, Relevant Unit History & Audit Log */}
                <div className="lg:col-span-5 p-4 sm:p-5 divide-y divide-slate-200">
                  {mediaFindingsText && (
                    <div className="pb-4">
                      <h3 className="text-xs font-bold text-[#173956] mb-1">ממצאי מדיה</h3>
                      <p className="text-sm leading-relaxed text-slate-800">{mediaFindingsText}</p>
                    </div>
                  )}

                  {/* Relevant Property History (Staff-Only) */}
                  <details className={`${mediaFindingsText ? 'py-4' : 'pb-4'} group`} open>
                    <summary className="flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#173956]">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <History className="h-4 w-4 text-[#0D9488] shrink-0" aria-hidden="true" />
                        <span className="truncate">
                          היסטוריית נכס רלוונטית ({unitHistory.length})
                          {historySignalSummary ? ` · ${historySignalSummary}` : ''}
                        </span>
                      </span>
                      <ChevronDown
                        className="h-4 w-4 text-slate-400 shrink-0 transition-transform group-open:rotate-180"
                        aria-hidden="true"
                      />
                    </summary>

                    <div className="mt-3 space-y-2">
                      <p className="text-xs text-slate-500">לצוות בלבד — לא חשוף לדייר</p>
                      {unitHistory.length === 0 ? (
                        <p className="text-sm text-slate-600">אין רשומות רלוונטיות לתקלה זו.</p>
                      ) : (
                        unitHistory.map((h) => (
                          <div
                            key={h.id}
                            className="rounded-lg border border-slate-200 bg-[#F8FAFC] px-3 py-2.5 text-sm"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#173956]">{h.summary}</span>
                              <span className="text-xs text-[#0F766E] whitespace-nowrap">
                                {h.leaseLabel} · {h.dateLabel}
                              </span>
                            </div>
                            <p className="mt-1 text-xs text-slate-600">
                              בעל מקצוע: {h.trade} · {h.notes}
                            </p>
                          </div>
                        ))
                      )}
                      {selectedTicket.triage.staffRiskFlags?.length > 0 && (
                        <p className="text-xs font-semibold text-[#173956]">
                          דגלי סיכון פנימיים: {selectedTicket.triage.staffRiskFlags.join(' | ')}
                        </p>
                      )}
                    </div>
                  </details>

                  {/* Audit Trail */}
                  {selectedTicket.auditTrail.length > 0 && (
                    <details className="pt-4 group">
                      <summary className="flex items-center justify-between gap-2 cursor-pointer list-none text-sm font-semibold text-[#173956]">
                        <span>יומן מעקב תפעולי ({selectedTicket.auditTrail.length})</span>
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
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
