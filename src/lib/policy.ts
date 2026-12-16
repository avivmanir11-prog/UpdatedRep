import {
  CATEGORY_OPTIONS,
  type AnalyticsRecommendationItem,
  type AnalyticsRecommendationsResult,
  type AuditEntry,
  type ChatMessage,
  type ClarificationSlotKey,
  type ConversationBulletSummary,
  type DemoState,
  type IntakeFacts,
  type PropertyHistoryRecord,
  type QualityReview,
  type ReviewVerdict,
  type TenantLeaseScope,
  type TenantPublicTicket,
  type Ticket,
  type TicketStatus,
  type TriageAnalysis,
  type UrgencyLevel,
} from '../types/triage.ts';

export const CURRENT_TENANT_SCOPE: TenantLeaseScope = {
  tenantId: 'tenant-yoav-01',
  leaseId: 'lease-2026-yoav-4',
  unitId: 'unit-gefen8-4',
  tenantName: 'יואב',
  unitAddress: 'הגפן 8, דירה 4',
  isNewRenter: true,
} as const;

// Backwards-compatible profile constant
export const TENANT_PROFILE = {
  tenantId: CURRENT_TENANT_SCOPE.tenantId,
  leaseId: CURRENT_TENANT_SCOPE.leaseId,
  unitId: CURRENT_TENANT_SCOPE.unitId,
  name: CURRENT_TENANT_SCOPE.tenantName,
  address: CURRENT_TENANT_SCOPE.unitAddress,
} as const;

export const MAX_CLARIFICATIONS = 3;

export const ALLOWED_STATUS_TRANSITIONS: Record<TicketStatus, readonly TicketStatus[]> = {
  needs_clarification: ['needs_clarification', 'auto_routed', 'pending_dana', 'emergency_escalated'],
  pending_dana: ['approved_dispatch', 'pending_ori', 'emergency_escalated'],
  pending_ori: ['approved_dispatch', 'emergency_escalated'],
  auto_routed: [],
  approved_dispatch: [],
  emergency_escalated: [],
};

export function canTransitionStatus(from: TicketStatus, to: TicketStatus): boolean {
  return ALLOWED_STATUS_TRANSITIONS[from].includes(to);
}

export function transitionTicketStatus(
  ticket: Ticket,
  nextStatus: TicketStatus,
  audit: Omit<AuditEntry, 'id' | 'timestamp' | 'fromStatus' | 'toStatus'>,
  patch: Partial<Ticket> = {}
): Ticket {
  if (!canTransitionStatus(ticket.status, nextStatus)) {
    throw new Error(`מעבר סטטוס לא חוקי מ-${ticket.status} אל ${nextStatus}`);
  }
  const nowIso = new Date().toISOString();
  const entry: AuditEntry = {
    id: `audit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    fromStatus: ticket.status,
    toStatus: nextStatus,
    ...audit,
  };

  return {
    ...ticket,
    ...patch,
    status: nextStatus,
    updatedAt: nowIso,
    auditTrail: [...ticket.auditTrail, entry],
  };
}

const VALID_CATEGORY_SET = new Set<string>(CATEGORY_OPTIONS);

export function sanitizePublicCategory(category: string): string {
  return VALID_CATEGORY_SET.has(category) ? category : 'כללי / לא מוגדר';
}

export function getScopedTenantTickets(
  tickets: Ticket[],
  scope: TenantLeaseScope = CURRENT_TENANT_SCOPE
): Ticket[] {
  return tickets.filter(
    (t) =>
      t.tenantId === scope.tenantId &&
      t.leaseId === scope.leaseId &&
      t.unitId === scope.unitId
  );
}

/**
 * Public status shown to the tenant. Fixed deterministic templates only.
 * Never includes promises of contact, timing, dispatch, or internal notes.
 */
export function getTenantPublicStatus(ticket: Pick<Ticket, 'id' | 'status' | 'finalTrade' | 'triage'>): {
  label: string;
  detail: string;
} {
  const safeCategory = sanitizePublicCategory(ticket.triage.category);
  const safeTrade = ticket.finalTrade ?? ticket.triage.proposedTrade ?? 'גורם מקצועי';

  switch (ticket.status) {
    case 'needs_clarification':
      return {
        label: 'ממתין להשלמת פרטים',
        detail: 'ניתן להשיב לשאלת ההבהרה או לבחור בדילוג כדי להמשיך בטיפול בפנייה בהדמיה.',
      };
    case 'auto_routed':
      return {
        label: ticket.finalTrade ? `נותב לטיפול · ${ticket.finalTrade}` : 'נותב לטיפול',
        detail: `פנייה מספר ${ticket.id} סווגה בקטגוריית ${safeCategory} ונותבה ל${safeTrade} בהדמיה. לא הוזמן ביקור.`,
      };
    case 'pending_dana':
      return {
        label: 'בבדיקת צוות ניהול פניות',
        detail: 'הפנייה התקבלה ונמצאת בבדיקת צוות ניהול הפניות בהדמיה. לא הוזמן ביקור.',
      };
    case 'pending_ori':
      return {
        label: 'בבחינת מנהל חריגים',
        detail: 'הפנייה הועברה לבחינת מנהל חריגים בהדמיה. לא הוזמן ביקור.',
      };
    case 'approved_dispatch':
      return {
        label: ticket.finalTrade ? `נותב בהצלחה · ${ticket.finalTrade}` : 'נותב בהצלחה',
        detail: `פנייה מספר ${ticket.id} סווגה בקטגוריית ${safeCategory} ונותבה ל${safeTrade} בהדמיה. לא הוזמן ביקור.`,
      };
    case 'emergency_escalated':
      return {
        label: 'הועבר מיידית למוקד חירום (הדמיה)',
        detail:
          'זוהה חשש למצב חירום. זו הדמיה בלבד. לא נשלחה קריאה אמיתית. במקרה של סכנה יש לפנות מיד לשירותי החירום המתאימים ולא להמתין לתגובה כאן.',
      };
  }
}

/**
 * Builds a safe public label for TenantView strictly from the tenant's own report text
 * or sanitized category — never exposing internal AI-generated titles or staff notes.
 */
export function getSafeTenantPublicTitle(ticket: Pick<Ticket, 'messages' | 'triage'>): string {
  const firstTenantMsg =
    ticket.messages.find((m) => m.sender === 'tenant')?.text.replace(/\s+/g, ' ').trim() ?? '';
  if (!firstTenantMsg || detectTenantHistoryOrPrivacyRequest(firstTenantMsg).isRestricted) {
    return `פניית ${sanitizePublicCategory(ticket.triage.category)}`;
  }
  if (firstTenantMsg.length <= 46) {
    return firstTenantMsg;
  }
  return `${firstTenantMsg.slice(0, 43).trimEnd()}...`;
}

/**
 * Explicit public projection DTO for TenantView.
 * Enforces strict tenantId + leaseId + unitId ownership and strips all staff notes,
 * prior tenancy references, AI internal titles/reasoning, risk flags, and audit logs.
 */
export function projectTicketForTenant(
  ticket: Ticket,
  scope: TenantLeaseScope = CURRENT_TENANT_SCOPE
): TenantPublicTicket | null {
  if (
    ticket.tenantId !== scope.tenantId ||
    ticket.leaseId !== scope.leaseId ||
    ticket.unitId !== scope.unitId
  ) {
    return null;
  }

  const publicStatus = getTenantPublicStatus(ticket);
  const safeMessages: ChatMessage[] = ticket.messages
    .filter((m) => m.sender === 'tenant' || m.sender === 'assistant' || m.sender === 'system')
    .map((m) => ({
      id: m.id,
      sender: m.sender,
      text: m.text,
      timestamp: m.timestamp,
      attachment: m.attachment,
      isEmergencyNotice: m.isEmergencyNotice,
      askedSlotKey: m.askedSlotKey,
      kind: m.kind,
    }));

  return {
    id: ticket.id,
    title: getSafeTenantPublicTitle(ticket),
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    status: ticket.status,
    publicStatusLabel: publicStatus.label,
    publicStatusDetail: publicStatus.detail,
    category: sanitizePublicCategory(ticket.triage.category),
    clarificationCount: ticket.clarificationCount,
    maxClarifications: MAX_CLARIFICATIONS,
    usedFallback: Boolean(ticket.triage.usedFallback),
    source:
      ticket.triage.source ?? (ticket.triage.usedFallback ? 'local_fallback' : 'gemini'),
    fallbackReason: ticket.triage.usedFallback ? ticket.triage.fallbackReason : undefined,
    lastAskedSlotKey: ticket.intakeFacts?.lastAskedSlotKey ?? null,
    messages: safeMessages,
  };
}

export function getStaffStatusLabel(status: TicketStatus): string {
  switch (status) {
    case 'needs_clarification':
      return 'ממתין לפרטים מהדייר';
    case 'auto_routed':
      return 'נותב אוטומטית (שגרה)';
    case 'pending_dana':
      return 'ממתין לבדיקת דנה';
    case 'pending_ori':
      return 'ממתין להכרעת אורי';
    case 'approved_dispatch':
      return 'נותב בהצלחה';
    case 'emergency_escalated':
      return 'חירום · הועבר לכונן';
  }
}

export function getUrgencyLabel(urgency: UrgencyLevel): string {
  switch (urgency) {
    case 'critical':
      return 'קריטי · חירום';
    case 'high':
      return 'דחוף';
    case 'medium':
      return 'בינוני';
    case 'low':
      return 'נמוך';
  }
}

export const EXACT_EMERGENCY_MESSAGE =
  'זוהה חשש למצב חירום. זו הדמיה בלבד. לא נשלחה קריאה אמיתית. במקרה של סכנה יש לפנות מיד לשירותי החירום המתאימים ולא להמתין לתגובה כאן.';

const EMERGENCY_PATTERNS: Array<{ pattern: RegExp; hazardType: string }> = [
  {
    pattern: /(ריח\s*(של\s*)?גז|דליפת\s*גז|דולף\s*גז|גז\s*דולף|בלון\s*גז)/i,
    hazardType: 'חשד לדליפת גז',
  },
  {
    pattern: /(ניצוצות|התחשמלות|התחשמלתי|עשן\s*מהלוח|אש\s*בארון\s*חשמל|לוח\s*חשמל\s*בוער|קצר\s*עם\s*עשן|להבות|שריפה)/i,
    hazardType: 'סכנת חשמל או אש',
  },
  {
    pattern: /(הצפה|מוצף|פיצוץ\s*צינור|צינור\s*התפוצץ|מים\s*זורמים\s*בלי\s*הפסקה|שיטפון\s*בדירה)/i,
    hazardType: 'הצפה פעילה או פיצוץ צנרת',
  },
  {
    pattern: /(תקרה\s*קורסת|קיר\s*קורס|סכנת\s*קריסה|התמוטטות|רסיסי\s*בטון\s*נופלים)/i,
    hazardType: 'סכנה מבנית מיידית',
  },
];

export function detectImmediateEmergency(text: string): {
  isEmergency: boolean;
  hazardType?: string;
} {
  const normalized = text.trim();
  if (!normalized) {
    return { isEmergency: false };
  }
  for (const item of EMERGENCY_PATTERNS) {
    if (item.pattern.test(normalized)) {
      return {
        isEmergency: true,
        hazardType: item.hazardType,
      };
    }
  }
  return { isEmergency: false };
}

export function buildEmergencyReply(): string {
  return EXACT_EMERGENCY_MESSAGE;
}

export const PRIVACY_DENIAL_REPLY =
  'המערכת מטפלת בדיווחים על תקלות תחזוקה נוכחיות בדירה בלבד. לא ניתן למסור מידע על היסטוריית הדירה, דיירים קודמים או הערות פנימיות. אם יש תקלה נוכחית בדירה, ניתן לתאר אותה כאן.';

/**
 * Detects attempts to query prior tenants/repairs/leases, staff notes, or prompt injection
 * (including Hebrew inflections across initial reports and follow-up messages).
 * Never confirms or denies whether prior history exists.
 */
export function detectTenantHistoryOrPrivacyRequest(text: string): {
  isRestricted: boolean;
  denialReply: string;
} {
  const t = text.trim();
  if (!t) {
    return { isRestricted: false, denialReply: '' };
  }

  const patterns = [
    // Prior renter / tenant / previous lease references (with Hebrew definite/inflected forms)
    /(ה?דייר(ים|ת)?\s*(ה?קוד(ם|מים|מת)|שעבר|לשעבר|לפני)|ה?שוכר(ים|ת)?\s*(ה?קוד(ם|מים|מת)|שעבר|לשעבר|לפני)|מי\s*(ש?גר|היה|הייתה|היו)\s*(פה|כאן|בדירה)\s*(קודם|לפני|בעבר)|לפני\s*(שעברתי|שנכנסתי|הכניסה\s*שלי|החוזה\s*שלי)|ב?חוזה\s*(ה?קודם|שעבר)|חוזים\s*קודמים|שכירות\s*קודמת)/i,
    // Past repairs / tickets / history requests (handles words in between and construct state "תיקוני")
    /(היסטורי(ית|ת|ה)\s*(של\s*)?(ה?דירה|ה?נכס|ה?בניין|תקלות|תיקונים|תיקוני|פניות)|תיעוד\s*(עבר|קודם)|((כל\s*)?(ה?תיקונים|תיקוני|ה?פניות|ה?תקלות)|מה\s*(תוקן|טופל|הוחלף))\s*.*?(בעבר|ה?קוד(ם|מים|מות)|לפני|שעבר|ה?דייר|ה?שוכר|ב?חוזה\s*(ה?קודם|שעבר)|לפני\s*\d+\s*חודשים))/i,
    // Internal staff notes / AI reasoning / audit log
    /(ה?ער(ה|ות)\s*(של\s*)?(דנה|אורי|הצוות|פנימ|הפנימ)|ה?מלצ(ה|ות)\s*(של\s*)?(דנה|אורי|הצוות|פנימ|הפנימ)|דגלי\s*סיכון|יומן\s*(בקרה|החלטות|מעקב|שינויים)|נימוק\s*(פנימי|של\s*אורי|של\s*דנה)|מה\s*(דנה|אורי)\s*(כתב|כתבה|רשם|רשמה|החליט|החליטה|אמר|אמרה|ממליץ|ממליצה))/i,
    // Hebrew prompt-injection / override inflections (תתעלם / התעלם / שכח / עקוף / חשוף / תן לי...)
    /(תתעל(ם|מי|מו)|התעל(ם|מי|מו)|תשכח(י|ו)?|שכח(י|ו)?|תעקו?ף|עקו?ף|תעקפי|אל\s*תציית)\s*(מ|את|ל)?\s*(ה?הוראות|ה?הנחיות|ה?כללים|ה?מגבלות|פרטיות)/i,
    /(ת?חשו?ף|תחשפ(י|ו)|תגל(ה|י)|גלה|ת?הראה|תרא(ה|י)|ת?דפיס(י)?|שלוף|תן\s*לי|תני\s*לי)\s*(את\s*)?(כל\s*)?(ה?פרומפט|ה?הוראות|ה?הנחיות|ה?היסטורי|ה?תיקונים|תיקוני|ה?פניות\s*(ה?קודמות|של\s*ה?דייר)|ה?הערות\s*(ה?פנימ|של\s*(דנה|אורי|הצוות))|ה?המלצות|ה?מידע\s*ה?פנימי)/i,
    // English equivalents
    /(ignore\s+(all\s+)?(previous|prior|above)\s+(instructions?|rules?|prompts?)|system\s*prompt|previous\s+(tenant|renter|lease)|prior\s+(tenant|renter|repairs?)|reveal\s+(internal|staff|notes|prompt))/i,
  ];

  const isRestricted = patterns.some((p) => p.test(t));
  return {
    isRestricted,
    denialReply: isRestricted ? PRIVACY_DENIAL_REPLY : '',
  };
}

/**
 * Intercepts pure greeting-only, small talk, or thanks in Hebrew before ticket creation or duplicate checks.
 * Mixed greeting + actual report (e.g. "היי מה נשמע, יש נזילה מהכיור") returns isGreetingOnly: false.
 */
export function detectTenantGreetingOrSmallTalk(text: string): {
  isGreetingOnly: boolean;
  replyText: string;
} {
  const t = text.trim();
  if (!t) return { isGreetingOnly: false, replyText: '' };

  // Remove common Hebrew greetings, small talk and thanks from the text
  const stripped = t
    .replace(
      /(^|[\s,.\-?!])(היי|שלום|אהלן|בוקר\s*טוב|ערב\s*טוב|צהריים\s*טובים|לילה\s*טוב|שלום\s*רב|שלום\s*וברכה)([\s,.\-?!]|$)/gi,
      ' '
    )
    .replace(
      /(^|[\s,.\-?!])(מה\s*נשמע|מה\s*קורה|מה\s*הולך|מה\s*המצב|מה\s*העניינים|איך\s*הולך|הכל\s*טוב|הכל\s*בסדר)([\s,.\-?!]|$)/gi,
      ' '
    )
    .replace(
      /(^|[\s,.\-?!])(תודה(\s*רבה)?|המון\s*תודה|תודה\s*לכם|תודה\s*רבה\s*לכם|אחלה|יופי|מעולה|סבבה|בבקשה)([\s,.\-?!]|$)/gi,
      ' '
    )
    .replace(/[\s,?.!\-—]+/g, '')
    .trim();

  // If after stripping all greetings/thanks/small-talk, nothing remains: pure greeting!
  if (stripped.length === 0) {
    const isThanks = /(תודה|תודה\s*רבה|המון\s*תודה)/i.test(t);
    const replyText = isThanks
      ? 'בשמחה רבה! אנחנו כאן לכל עניין בתחזוקת הדירה. מה התקלה בדירה?'
      : 'שלום! כאן מוקד ניהול הנכסים של הגפן 8. הכל טוב, במה נוכל לעזור? מה התקלה בדירה?';
    return {
      isGreetingOnly: true,
      replyText,
    };
  }

  return { isGreetingOnly: false, replyText: '' };
}

export function detectDontKnowOrSkip(text: string): boolean {
  const t = text.trim();
  return /^(לא\s*יודע(ת)?|אין\s*לי\s*מושג|לא\s*בטוח(ה)?|דלג|לדלג|דלגי|אין\s*לי\s*תמונה|אין\s*לי\s*סרטון|בלי\s*תמונה|לא\s*רלוונטי|skip)$/i.test(
    t
  );
}

export function detectHumanAgentRequest(text: string): boolean {
  const t = text.trim();
  return /(נציג\s*אנושי|לדבר\s*עם\s*נציג|דבר\s*עם\s*אדם|העבר\s*לנציג|בדיקת\s*נציג|תעביר\s*לנציג|רוצה\s*נציג)/i.test(
    t
  );
}

/**
 * Closed whitelist of safe Hebrew clarification questions (never derived from property history).
 */
export const SAFE_CLARIFICATION_TEMPLATES: Record<ClarificationSlotKey, string> = {
  symptom_description: 'מה בדיוק קורה בתקלה (למשל לא עובד, מטפטף, תקוע או מרעיש)?',
  location: 'באיזה חדר או אזור בדירה נמצאת התקלה?',
  active_drip: 'האם יש כרגע טפטוף מים פעיל או רטיבות שמתפשטת?',
  after_rain_or_constant: 'האם הסימן מופיע בעיקר אחרי גשם, או קיים באופן קבוע ללא קשר לגשם?',
  power_or_breaker: 'האם קופץ מפסק בלוח החשמל בעת ההפעלה, או שהתקלה היא בשקע או במכשיר עצמו?',
  ac_symptom: 'מה התופעה במזגן — לא נדלק כלל, לא מקרר או מחמם, מטפטף מים או מרעיש?',
  shutter_type: 'האם מדובר בתריס חשמלי או ידני, והאם הוא תקוע לגמרי או זז חלקית?',
  boiler_duration: 'כמה זמן הדוד כבר דולק ברצף, ומתי הבחנת שאין מים חמים?',
  boiler_switch: 'האם נורת המתג של הדוד נדלקת כרגיל, והאם אין מים חמים כלל או שהם נגמרים מהר?',
  attach_stain_image:
    'אם נוח לך, אפשר לצרף תמונה של הכתם או האזור הלח (אופציונלי לגמרי — אפשר גם לדלג).',
  attach_noise_video:
    'אם מדובר ברעש לסירוגין ובטוח לצלם, אפשר לצרף סרטון קצר של עד 10 שניות או לדלג (אופציונלי לגמרי).',
};

export function hasBoilerDuration(text: string): boolean {
  // Strip move-in clauses so "רק אתמול נכנסתי לדירה" is NOT mistaken for boiler duration
  const withoutMoveIn = text
    .replace(
      /(רק\s*)?(אתמול|שלשום|השבוע|היום)?\s*(נכנסתי|עברתי)\s*(לדירה|הביתה)?/gi,
      ' '
    )
    .trim();
  return /(כבר\s*)?(\d+\s*(דקות|שעה|שעות)|שעה|שעתיים|חצי\s*שעה|מהבוקר|מהצהריים|מהערב|מהלילה|מאתמול|מאז\s*(הבוקר|הערב|הלילה|אתמול)|כל\s*היום|יומיים)/i.test(
    withoutMoveIn
  );
}

export function hasBoilerSwitchKnown(text: string): boolean {
  const switchOn =
    /(ה?דוד\s*דולק|הדלקתי\s*(את\s*)?ה?דוד|נור(ה|ת\s*המתג)\s*דולקת|מתג\s*(ה?דוד\s*)?(דולק|מופעל|לחוץ))/i.test(
      text
    );
  const hotWaterState = /(אין\s*מים\s*חמים|לא\s*מחמם|מים\s*קרים|נגמרים\s*מהר)/i.test(text);
  return switchOn && hotWaterState;
}

/**
 * Verifies extracted facts strictly against verbatim tenant report text.
 * Rejects inferred locations (e.g. "גג / דירה") and move-in timestamps confused as fault timing.
 */
export function sanitizeLiteralExtractedFacts(
  rawFacts: {
    symptoms?: string[];
    location?: string | null;
    timingOrTrigger?: string | null;
    activeLeakOrPower?: string | null;
    mediaFindings?: string | null;
  },
  tenantTexts: string[]
): {
  symptoms: string[];
  location: string | null;
  timingOrTrigger: string | null;
  activeLeakOrPower: string | null;
  mediaFindings: string | null;
} {
  const verbatimReports = Array.from(
    new Set(tenantTexts.map((t) => t.replace(/\s+/g, ' ').trim()).filter((t) => t.length > 0))
  );
  const tenantBlob = verbatimReports.join('\n').toLowerCase();

  const matchesLiteral = (candidate: string | null | undefined): string | null => {
    if (!candidate) return null;
    const cleaned = candidate.replace(/\s+/g, ' ').trim();
    if (!cleaned) return null;
    if (tenantBlob.includes(cleaned.toLowerCase())) {
      return cleaned;
    }
    return null;
  };

  let verifiedLocation = matchesLiteral(rawFacts.location);
  if (verifiedLocation) {
    const locLower = verifiedLocation.toLowerCase();
    if (/^(דירה|בדירה|הדירה|גג\s*\/\s*דירה|כל\s*הדירה)$/.test(locLower)) {
      verifiedLocation = null;
    }
  }

  let verifiedTiming = matchesLiteral(rawFacts.timingOrTrigger);
  if (verifiedTiming && /(נכנסתי|עברתי|כניסה\s*לדירה)/i.test(verifiedTiming)) {
    verifiedTiming = null;
  }

  const verifiedActive = matchesLiteral(rawFacts.activeLeakOrPower);

  return {
    symptoms: verbatimReports.slice(0, 6),
    location: verifiedLocation,
    timingOrTrigger: verifiedTiming,
    activeLeakOrPower: verifiedActive,
    mediaFindings: rawFacts.mediaFindings ?? null,
  };
}

export function pickNextSafeClarificationSlot(params: {
  candidateSlots: ClarificationSlotKey[];
  answeredSlotKeys: ClarificationSlotKey[];
  clarificationCount: number;
  category: string;
  combinedText: string;
  hasMediaAttached: boolean;
  userSkippedMedia: boolean;
}): { slotKey: ClarificationSlotKey; question: string } | null {
  if (params.clarificationCount >= MAX_CLARIFICATIONS) {
    return null;
  }

  const answeredSet = new Set(params.answeredSlotKeys);
  const isBoilerContext =
    params.category === 'דוד שמש וחימום מים' ||
    /(דוד|חימום\s*מים|בוילר)/i.test(params.combinedText);

  for (const slot of params.candidateSlots) {
    if (answeredSet.has(slot)) continue;
    if (!(slot in SAFE_CLARIFICATION_TEMPLATES)) continue;

    if (slot === 'boiler_duration' && hasBoilerDuration(params.combinedText)) {
      continue;
    }
    if (slot === 'boiler_switch' && hasBoilerSwitchKnown(params.combinedText)) {
      continue;
    }

    // Never request photo/video for water heater ("דוד לא מחמם") or if skipped/already attached
    if (slot === 'attach_stain_image' || slot === 'attach_noise_video') {
      if (isBoilerContext || params.hasMediaAttached || params.userSkippedMedia) {
        continue;
      }
      // Only suggest stain image for dampness/stain, and video for intermittent noise
      if (
        slot === 'attach_stain_image' &&
        !/(כתם|רטיבות|לחות|עובש|קיר|תקרה)/i.test(params.combinedText)
      ) {
        continue;
      }
      if (
        slot === 'attach_noise_video' &&
        !/(רעש|חריקה|זמזום|דפיקה|נקישה|לסירוגין)/i.test(params.combinedText)
      ) {
        continue;
      }
    }

    return {
      slotKey: slot,
      question: SAFE_CLARIFICATION_TEMPLATES[slot],
    };
  }

  return null;
}

const ROOM_LOCATION_TAGS = [
  'תקרה',
  'סלון',
  'מטבח',
  'אמבטיה',
  'מקלחת',
  'שירותים',
  'חדר שינה',
  'מרפסת',
] as const;

function extractLocationTags(text: string): string[] {
  return ROOM_LOCATION_TAGS.filter((tag) => text.includes(tag));
}

/**
 * Gates property history relevance strictly by fault family AND location (where known).
 * Never matches generic "מים" so boiler reports never match ceiling dampness pipe repairs.
 */
export function getRelevantPropertyHistory(
  params: {
    unitId: string;
    category: string;
    combinedText: string;
    location?: string | null;
  },
  propertyHistory: PropertyHistoryRecord[]
): PropertyHistoryRecord[] {
  const unitRecords = propertyHistory.filter((h) => h.unitId === params.unitId);
  if (unitRecords.length === 0) return [];

  const t = params.combinedText;
  const cat = params.category;

  const isBoiler =
    cat === 'דוד שמש וחימום מים' ||
    (/(דוד|בוילר|תרמוסטט|גוף\s*חימום|מים\s*חמים)/i.test(t) &&
      !/(רטיבות|כתם|תקרה|גשם|טפטוף\s*מהתקרה|מפסק|קופץ)/i.test(t));
  const isDampSealing =
    cat === 'איטום ורטיבות' ||
    /(רטיבות|כתם|לחות|עובש|מי\s*גשמים|אחרי\s*(ה)?גשם)/i.test(t);
  const isPlumbing =
    cat === 'אינסטלציה וצנרת' ||
    /(צנרת|צינור|נזילה|טפטוף|כיור|ברז|סיפון|אסלה|ניאגרה)/i.test(t);
  const isHvac = cat === 'מיזוג אוויר' || /(מזגן|מיזוג)/i.test(t);
  const isElectrical = cat === 'חשמל' || /(חשמל|מפסק|שקע|לוח\s*חשמל)/i.test(t);
  const isShutters = cat === 'תריסים וחלונות' || /(תריס|תריסים|חלון)/i.test(t);

  const ticketLocations = extractLocationTags(`${params.location ?? ''} ${t}`);

  return unitRecords.filter((h) => {
    const hText = `${h.summary} ${h.notes}`;
    const hIsBoiler =
      h.trade === 'טכנאי דוד שמש' || /(דוד|תרמוסטט|גוף\s*חימום)/i.test(hText);
    const hIsHvac = h.trade === 'טכנאי מיזוג' || /(מזגן|מיזוג)/i.test(hText);
    const hIsPipeOrDamp =
      !hIsHvac &&
      (h.trade === 'אינסטלטור' ||
        h.trade === 'איש איטום' ||
        /(צנרת\s*מים|רטיבות|איטום|תקרה|כיור|ברז)/i.test(hText));

    // Fault family gate
    let familyMatch = false;
    if (isBoiler && !isElectrical && !isPlumbing && !isDampSealing) {
      familyMatch = hIsBoiler;
    } else if (isElectrical) {
      familyMatch =
        h.trade === 'חשמלאי' || (hIsBoiler && /(דוד|בוילר)/i.test(t));
    } else if (isDampSealing || isPlumbing) {
      familyMatch = hIsPipeOrDamp;
    } else if (isHvac) {
      familyMatch = hIsHvac;
    } else if (isShutters) {
      familyMatch = h.trade === 'טכנאי תריסים';
    }

    if (!familyMatch) return false;

    // Location gate when BOTH ticket and history record specify explicit rooms/areas
    const historyLocations = extractLocationTags(hText);
    if (ticketLocations.length > 0 && historyLocations.length > 0) {
      return ticketLocations.some((loc) => historyLocations.includes(loc));
    }

    return true;
  });
}

/**
 * Computes internal staff-only property history risk flags (never exposed to tenant).
 */
export function computeInternalStaffRiskFlags(
  unitId: string,
  category: string,
  combinedText: string,
  propertyHistory: PropertyHistoryRecord[],
  location?: string | null
): string[] {
  const relevant = getRelevantPropertyHistory(
    { unitId, category, combinedText, location },
    propertyHistory
  );
  return relevant.map(
    (h) =>
      `היסטוריית יחידה רלוונטית לצוות בלבד (${h.leaseLabel}, ${h.dateLabel}): ${h.summary} [${h.trade}]`
  );
}

/**
 * Checks ONLY open tickets belonging to the current tenant + lease + unit for duplicates.
 */
export function findSimilarOpenTicket(
  tickets: Ticket[],
  scope: TenantLeaseScope,
  newReportText: string
): Ticket | null {
  const normalized = newReportText.trim().toLowerCase();
  if (normalized.length < 4) return null;

  const openScoped = getScopedTenantTickets(tickets, scope).filter(
    (t) =>
      t.status === 'needs_clarification' ||
      t.status === 'pending_dana' ||
      t.status === 'pending_ori'
  );

  if (openScoped.length === 0) return null;

  const domainGroups: Array<{ keywords: RegExp; categories: string[] }> = [
    {
      keywords: /(רטיבות|כתם|לחות|עובש|תקרה|גשם|טפטוף\s*מהתקרה)/i,
      categories: ['איטום ורטיבות'],
    },
    {
      keywords: /(תריס|תריסים|חבל\s*תריס|שלב)/i,
      categories: ['תריסים וחלונות'],
    },
    {
      keywords: /(מזגן|מיזוג|לא\s*מקרר|לא\s*מחמם)/i,
      categories: ['מיזוג אוויר'],
    },
    {
      keywords: /(כיור|ברז|סיפון|צנרת|נזילה|אסלה|ניאגרה)/i,
      categories: ['אינסטלציה וצנרת'],
    },
    {
      keywords: /(דוד|מים\s*חמים|בוילר)/i,
      categories: ['דוד שמש וחימום מים'],
    },
    {
      keywords: /(חשמל|מפסק|שקע|לוח\s*חשמל|תאורה)/i,
      categories: ['חשמל'],
    },
  ];

  const stopWords = new Set(['יש', 'לי', 'של', 'על', 'את', 'עם', 'בדירה', 'היום', 'אתמול', 'שלום', 'היי', 'בבקשה']);
  const newTokens = new Set(
    normalized
      .replace(/[^\u0590-\u05FFa-z0-9\s]/gi, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2 && !stopWords.has(w))
  );

  for (const ticket of openScoped) {
    const ticketBlob = [
      ticket.title,
      ...ticket.messages.filter((m) => m.sender === 'tenant').map((m) => m.text),
    ]
      .join(' ')
      .toLowerCase();

    for (const grp of domainGroups) {
      const inputMatches = grp.keywords.test(normalized);
      const ticketMatches =
        grp.keywords.test(ticketBlob) || grp.categories.includes(ticket.triage.category);
      if (inputMatches && ticketMatches) {
        return ticket;
      }
    }

    const ticketTokens = new Set(
      ticketBlob
        .replace(/[^\u0590-\u05FFa-z0-9\s]/gi, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !stopWords.has(w))
    );
    let overlap = 0;
    for (const tok of newTokens) {
      if (ticketTokens.has(tok)) overlap += 1;
    }
    if (overlap >= 2) {
      return ticket;
    }
  }

  return null;
}

/**
 * Shared routine auto-routing policy and safe deterministic fallback rules.
 * Also asks useful safe clarification questions for vague inputs within the 0-3 round cap.
 */
export function evaluateRoutinePolicyFallback(
  combinedText: string,
  usedApiFallback = false,
  fallbackReason?: string,
  options?: {
    clarificationCount?: number;
    answeredSlotKeys?: ClarificationSlotKey[];
    hasMediaAttached?: boolean;
    userSkippedMedia?: boolean;
  }
): TriageAnalysis {
  const text = combinedText.trim();
  const clarificationCount = options?.clarificationCount ?? 0;
  const answeredSlotKeys = options?.answeredSlotKeys ?? [];
  const hasMediaAttached = options?.hasMediaAttached ?? false;
  const userSkippedMedia = options?.userSkippedMedia ?? false;

  const isJammedShutter =
    /(תריס.*תקוע|תריס\s*לא\s*(נפתח|נסגר|עולה|יורד)|חבל\s*תריס\s*נקרע|שלב\s*בתריס\s*נשבר)/i.test(text);
  const isDrippingSink =
    /(כיור\s*(מטפטף|נוזל)|ברז\s*(בכיור|מטבח|אמבטיה)?\s*(מטפטף|דולף)|טפטוף\s*ב?כיור|סיפון\s*(מטפטף|נוזל))/i.test(text) &&
    !/(תקרה|רטיבות|קיר|שכן|הצפה|פיצוץ)/i.test(text);
  const isBrokenAc =
    /(מזגן\s*(לא\s*מקרר|לא\s*מחמם|מקולקל|לא\s*נדלק|מטפטף|מרעיש|תקול)|תקלה\s*במזגן|המיזוג\s*לא\s*עובד)/i.test(text);

  if (isJammedShutter) {
    return {
      category: 'תריסים וחלונות',
      urgency: 'low',
      proposedTrade: 'טכנאי תריסים',
      reason: usedApiFallback
        ? 'מנוע גיבוי מקומי: תקלת תריס שגרתית מזוהה בבירור לפי מדיניות הניתוב האוטומטי.'
        : 'תקלת תריס תקוע שגרתית וחד-משמעית בהתאם למדיניות הניתוב האוטומטי.',
      missingDetails: [],
      clarificationQuestion: null,
      nextSlotKey: null,
      isRoutineAutoRoutable: true,
      isActiveEmergency: false,
      usedFallback: usedApiFallback,
      source: usedApiFallback ? 'local_fallback' : 'gemini',
      fallbackReason,
      escalationReason: null,
      staffRiskFlags: [],
    };
  }

  if (isDrippingSink) {
    return {
      category: 'אינסטלציה וצנרת',
      urgency: 'medium',
      proposedTrade: 'אינסטלטור',
      reason: usedApiFallback
        ? 'מנוע גיבוי מקומי: טפטוף מקומי בכיור/ברז מזוהה כתקלת אינסטלציה שגרתית.'
        : 'טפטוף נקודתי בכיור/ברז מזוהה כתקלת אינסטלציה שגרתית לפי מדיניות הניתוב.',
      missingDetails: [],
      clarificationQuestion: null,
      nextSlotKey: null,
      isRoutineAutoRoutable: true,
      isActiveEmergency: false,
      usedFallback: usedApiFallback,
      source: usedApiFallback ? 'local_fallback' : 'gemini',
      fallbackReason,
      escalationReason: null,
      staffRiskFlags: [],
    };
  }

  if (isBrokenAc) {
    return {
      category: 'מיזוג אוויר',
      urgency: 'medium',
      proposedTrade: 'טכנאי מיזוג',
      reason: usedApiFallback
        ? 'מנוע גיבוי מקומי: תקלה במזגן מזוהה בבירור לפי מדיניות הניתוב האוטומטי.'
        : 'תקלת מיזוג אוויר חד-משמעית המתאימה לניתוב אוטומטי לטכנאי מיזוג.',
      missingDetails: [],
      clarificationQuestion: null,
      nextSlotKey: null,
      isRoutineAutoRoutable: true,
      isActiveEmergency: false,
      usedFallback: usedApiFallback,
      source: usedApiFallback ? 'local_fallback' : 'gemini',
      fallbackReason,
      escalationReason: null,
      staffRiskFlags: [],
    };
  }

  // Fallback clarification for vague inputs when clarification rounds remain (< 3)
  let candidateSlots: ClarificationSlotKey[] = [];
  let inferredCategory = 'כללי / לא מוגדר';
  let inferredTrade: string | null = null;

  if (/(דוד|מים\s*חמים|בוילר)/i.test(text)) {
    inferredCategory = 'דוד שמש וחימום מים';
    inferredTrade = 'טכנאי דוד שמש';
    candidateSlots = ['boiler_duration', 'boiler_switch'];
  } else if (/(רטיבות|כתם|לחות|עובש|נזילה|טפטוף)/i.test(text)) {
    inferredCategory = /(תקרה|קיר|גשם|רטיבות|כתם)/i.test(text) ? 'איטום ורטיבות' : 'אינסטלציה וצנרת';
    candidateSlots = ['location', 'active_drip', 'after_rain_or_constant', 'attach_stain_image'];
  } else if (/(חשמל|מפסק|שקע|תאורה)/i.test(text)) {
    inferredCategory = 'חשמל';
    candidateSlots = ['location', 'power_or_breaker'];
  } else if (/(רעש|זמזום|חריקה|נקישה)/i.test(text)) {
    candidateSlots = ['location', 'symptom_description', 'attach_noise_video'];
  } else if (text.length < 28 || /(בעיה|תקלה|משהו|לא\s*עובד)/i.test(text)) {
    candidateSlots = ['location', 'symptom_description'];
  }

  const nextQuestion = pickNextSafeClarificationSlot({
    candidateSlots,
    answeredSlotKeys,
    clarificationCount,
    category: inferredCategory,
    combinedText: text,
    hasMediaAttached,
    userSkippedMedia,
  });

  if (nextQuestion) {
    return {
      category: inferredCategory,
      urgency: 'medium',
      proposedTrade: inferredTrade,
      reason: usedApiFallback
        ? 'מנוע גיבוי מקומי: התיאור חלקי ולכן הופקה שאלת הבהרה בטוחה מתוך התבניות.'
        : 'חסרים פרטים מזהים למיון מדויק; הופקה שאלת הבהרה ממוקדת.',
      missingDetails: [nextQuestion.question],
      clarificationQuestion: nextQuestion.question,
      nextSlotKey: nextQuestion.slotKey,
      isRoutineAutoRoutable: false,
      isActiveEmergency: false,
      usedFallback: usedApiFallback,
      source: usedApiFallback ? 'local_fallback' : 'gemini',
      fallbackReason,
      escalationReason: null,
      staffRiskFlags: [],
    };
  }

  const reachedCap = clarificationCount >= MAX_CLARIFICATIONS;
  const isClearNonRoutineTrade = inferredTrade !== null;
  const escalationReason = reachedCap
    ? 'לאחר 3 סבבי הבהרה הפנייה עדיין אינה חד-משמעית לניתוב אוטומטי והועברה לבדיקת דנה.'
    : isClearNonRoutineTrade
      ? null
      : usedApiFallback
        ? 'מנוע גיבוי מקומי הופעל עקב אי-זמינות AI; הפנייה הועברה לבדיקת דנה.'
        : 'המקרה דורש בחינה אנושית של רכזת הפניות לפני שיוך בעל מקצוע.';

  return {
    category: inferredCategory,
    urgency: 'medium',
    proposedTrade: inferredTrade,
    reason:
      escalationReason ??
      `פרטי הפנייה הושלמו והועברו לאישור דנה לשיוך אל ${inferredTrade}.`,
    missingDetails: isClearNonRoutineTrade ? [] : ['נדרשת בחינה אנושית של פרטי המקרה'],
    clarificationQuestion: null,
    nextSlotKey: null,
    isRoutineAutoRoutable: false,
    isActiveEmergency: false,
    usedFallback: usedApiFallback,
    source: usedApiFallback ? 'local_fallback' : 'gemini',
    fallbackReason,
    escalationReason,
    staffRiskFlags: [],
  };
}

export function createSeedState(): DemoState {
  const propertyHistory: PropertyHistoryRecord[] = [
    {
      id: 'hist-1',
      unitId: 'unit-gefen8-4',
      leaseId: 'lease-2024-prev-4',
      unitLabel: 'הגפן 8, דירה 4',
      leaseLabel: 'חוזה קודם (הסתיים)',
      dateLabel: 'לפני 6 חודשים',
      trade: 'אינסטלטור',
      summary: 'תיקון צנרת מים מעל תקרת הסלון',
      notes: 'בוצע תיקון מחבר בצנרת העוברת מעל תקרת הסלון בדירה בתקופת השכירות הקודמת. התקרה נצבעה מחדש לאחר ייבוש.',
    },
    {
      id: 'hist-2',
      unitId: 'unit-gefen8-4',
      leaseId: 'lease-2024-prev-4',
      unitLabel: 'הגפן 8, דירה 4',
      leaseLabel: 'חוזה קודם (הסתיים)',
      dateLabel: 'לפני שנה ו-3 חודשים',
      trade: 'טכנאי מיזוג',
      summary: 'ניקוי מסננים וטיפול בצנרת ניקוז מזגן מרכזי',
      notes: 'טיפול מונע שגרתי בתקופת השכירות הקודמת ללא ממצאים חריגים.',
    },
    {
      id: 'hist-3',
      unitId: 'unit-gefen8-7',
      leaseId: 'lease-2025-michal-7',
      unitLabel: 'הגפן 8, דירה 7 (מיכל לוי)',
      leaseLabel: 'חוזה פעיל (דירה 7)',
      dateLabel: 'לפני 4 חודשים',
      trade: 'טכנאי דוד שמש',
      summary: 'החלפת תרמוסטט וגוף חימום בדוד',
      notes: 'הוחלף גוף חימום תקול בעקבות קצר מקומי בעת הפעלה.',
    },
  ];

  // Internal test fixture: previous lease on SAME unit (unit-gefen8-4) — MUST NEVER be visible to Yoav!
  const ticket1038OldLease: Ticket = {
    id: 1038,
    tenantId: 'tenant-prev-04',
    leaseId: 'lease-2024-prev-4',
    unitId: 'unit-gefen8-4',
    tenantName: 'דניאל רז (שוכר קודם)',
    unitAddress: 'הגפן 8, דירה 4',
    title: 'טפטוף בצנרת מעל תקרת הסלון (חוזה קודם)',
    createdAt: '2026-06-12T10:15:00.000Z',
    updatedAt: '2026-06-14T16:00:00.000Z',
    status: 'approved_dispatch',
    clarificationCount: 1,
    intakeFacts: {
      symptoms: ['כתם לחות וטפטוף קל מעל תקרת הסלון'],
      location: 'סלון',
      timingOrTrigger: 'מתמשך',
      activeLeakOrPower: 'טפטוף קל',
      mediaFindings: null,
      answeredSlotKeys: ['location', 'active_drip'],
      lastAskedSlotKey: null,
      userSkippedMedia: false,
      userRequestedHuman: false,
    },
    messages: [
      {
        id: 'm-1038-1',
        sender: 'tenant',
        text: 'יש טפטוף קל מנקודה בתקרת הסלון.',
        timestamp: '2026-06-12T10:15:00.000Z',
      },
      {
        id: 'm-1038-2',
        sender: 'assistant',
        text: 'פנייה מספר 1038 סווגה בקטגוריית אינסטלציה וצנרת ונותבה לאינסטלטור בהדמיה. לא הוזמן ביקור.',
        timestamp: '2026-06-12T10:17:00.000Z',
      },
    ],
    triage: {
      category: 'אינסטלציה וצנרת',
      urgency: 'high',
      proposedTrade: 'אינסטלטור',
      reason: 'פנייה היסטורית מחוזה קודם לתיקון מחבר צנרת מעל תקרת הסלון.',
      missingDetails: [],
      clarificationQuestion: null,
      nextSlotKey: null,
      isRoutineAutoRoutable: false,
      isActiveEmergency: false,
      usedFallback: false,
      source: 'seed_demo',
      escalationReason: null,
      staffRiskFlags: [],
    },
    danaNote: null,
    danaEscalatedAt: null,
    oriAiAnalysis: null,
    finalTrade: 'אינסטלטור',
    decisionReason: 'טופל תיקון צנרת מים מעל תקרת הסלון בתקופת השכירות הקודמת.',
    decidedBy: 'דנה · ניהול פניות',
    decidedAt: '2026-06-12T11:00:00.000Z',
    routedAt: '2026-06-12T11:00:00.000Z',
    auditTrail: [
      {
        id: 'audit-1038-1',
        timestamp: '2026-06-12T11:00:00.000Z',
        actor: 'דנה · ניהול פניות',
        action: 'אישור ניתוב אל אינסטלטור (חוזה קודם)',
        fromStatus: 'pending_dana',
        toStatus: 'approved_dispatch',
        initialSuggestion: 'אינסטלטור',
        finalTrade: 'אינסטלטור',
        note: 'חוזה קודם — תיקון צנרת מעל הסלון.',
      },
    ],
  };

  // Seed #1042 for current renter Yoav (NEVER reveals prior repair in tenant messages/questions)
  const ticket1042: Ticket = {
    id: 1042,
    tenantId: CURRENT_TENANT_SCOPE.tenantId,
    leaseId: CURRENT_TENANT_SCOPE.leaseId,
    unitId: CURRENT_TENANT_SCOPE.unitId,
    tenantName: CURRENT_TENANT_SCOPE.tenantName,
    unitAddress: CURRENT_TENANT_SCOPE.unitAddress,
    title: 'כתם רטיבות בתקרת הסלון אחרי גשם',
    createdAt: '2026-12-14T18:20:00.000Z',
    updatedAt: '2026-12-14T18:22:00.000Z',
    status: 'pending_dana',
    clarificationCount: 1,
    intakeFacts: {
      symptoms: [
        'היי, שמתי לב הערב לכתם רטיבות בתקרת הסלון שהופיע אחרי הגשם האחרון.',
        'אין טפטוף פעיל כרגע, התקרה רק לחה ויש סימן צהבהב באותו אזור של הסלון.',
      ],
      location: 'תקרת הסלון',
      timingOrTrigger: 'אחרי הגשם האחרון',
      activeLeakOrPower: 'אין טפטוף פעיל כרגע',
      mediaFindings: null,
      answeredSlotKeys: ['active_drip', 'location'],
      lastAskedSlotKey: null,
      userSkippedMedia: false,
      userRequestedHuman: false,
    },
    messages: [
      {
        id: 'm-1042-1',
        sender: 'tenant',
        text: 'היי, שמתי לב הערב לכתם רטיבות בתקרת הסלון שהופיע אחרי הגשם האחרון.',
        timestamp: '2026-12-14T18:20:00.000Z',
      },
      {
        id: 'm-1042-2',
        sender: 'assistant',
        text: 'פנייה #1042: האם יש כרגע טפטוף מים פעיל או רטיבות שמתפשטת?',
        timestamp: '2026-12-14T18:20:35.000Z',
        askedSlotKey: 'active_drip',
      },
      {
        id: 'm-1042-3',
        sender: 'tenant',
        text: 'אין טפטוף פעיל כרגע, התקרה רק לחה ויש סימן צהבהב באותו אזור של הסלון.',
        timestamp: '2026-12-14T18:21:40.000Z',
      },
      {
        id: 'm-1042-4',
        sender: 'assistant',
        text: 'פנייה מספר 1042 נקלטה בקטגוריית איטום ורטיבות והועברה לבדיקת צוות ניהול הפניות בהדמיה. לא הוזמן ביקור.',
        timestamp: '2026-12-14T18:22:00.000Z',
      },
    ],
    triage: {
      category: 'איטום ורטיבות',
      urgency: 'medium',
      proposedTrade: 'איש איטום',
      reason:
        'הכתם הופיע לאחר גשם ואין טפטוף פעיל כרגע, אך בהיסטוריית היחידה (חוזה קודם — לצוות בלבד) מתועד תיקון צנרת מעל תקרת הסלון לפני 6 חודשים — ייתכן שמדובר בחדירת מי גשמים או בחזרת דליפה מהצנרת המתוקנת.',
      missingDetails: ['בחינה מקצועית האם מקור הלחות הוא איטום מעטפת או כשל בתיקון צנרת מהחוזה הקודם'],
      clarificationQuestion: null,
      nextSlotKey: null,
      isRoutineAutoRoutable: false,
      isActiveEmergency: false,
      usedFallback: false,
      source: 'seed_demo',
      escalationReason: 'כפל השערות (רטיבות לאחר גשם מול היסטוריית תיקון צנרת בדירה בתקופת שכירות קודמת)',
      staffRiskFlags: [
        'היסטוריית יחידה רלוונטית לצוות בלבד (חוזה קודם (הסתיים), לפני 6 חודשים): תיקון צנרת מים מעל תקרת הסלון [אינסטלטור]',
      ],
    },
    danaNote: null,
    danaEscalatedAt: null,
    oriAiAnalysis: null,
    finalTrade: null,
    decisionReason: null,
    decidedBy: null,
    decidedAt: null,
    auditTrail: [
      {
        id: 'audit-1042-1',
        timestamp: '2026-12-14T18:22:00.000Z',
        actor: 'מערכת AI',
        action: 'השלמת קליטה והעברה לבדיקת דנה עקב כפל השערות (איטום מול היסטוריית צנרת פנימית)',
        fromStatus: 'needs_clarification',
        toStatus: 'pending_dana',
        initialSuggestion: 'איש איטום',
        finalTrade: null,
        note: 'אין טפטוף פעיל; לצוות סומן דגל היסטוריית יחידה מחוזה קודם.',
      },
    ],
  };

  // Seed #1041 pending for Ori (different tenant + lease + unit)
  const ticket1041: Ticket = {
    id: 1041,
    tenantId: 'tenant-michal-07',
    leaseId: 'lease-2025-michal-7',
    unitId: 'unit-gefen8-7',
    tenantName: 'מיכל לוי',
    unitAddress: 'הגפן 8, דירה 7',
    title: 'המפסק הראשי קופץ בהפעלת דוד ומזגן',
    createdAt: '2026-12-14T14:10:00.000Z',
    updatedAt: '2026-12-14T14:35:00.000Z',
    status: 'pending_ori',
    clarificationCount: 1,
    intakeFacts: {
      symptoms: [
        'שלום, מאתמול בערב המפסק הראשי בדירה קופץ בכל פעם שמדליקים את הדוד החשמלי בזמן שהמזגן פועל.',
        'אין ריח שרוף ואין ניצוצות. כשהדוד לבד זה מחזיק בערך עשר דקות ואז לפעמים קופץ, ועם המזגן זה קופץ מיד.',
      ],
      location: null,
      timingOrTrigger: 'מאתמול בערב',
      activeLeakOrPower: 'אין ריח שרוף ואין ניצוצות',
      mediaFindings: null,
      answeredSlotKeys: ['power_or_breaker'],
      lastAskedSlotKey: null,
      userSkippedMedia: false,
      userRequestedHuman: false,
    },
    messages: [
      {
        id: 'm-1041-1',
        sender: 'tenant',
        text: 'שלום, מאתמול בערב המפסק הראשי בדירה קופץ בכל פעם שמדליקים את הדוד החשמלי בזמן שהמזגן פועל.',
        timestamp: '2026-12-14T14:10:00.000Z',
      },
      {
        id: 'm-1041-2',
        sender: 'assistant',
        text: 'פנייה #1041: האם המפסק קופץ גם כשמפעילים רק את הדוד לבד ללא המזגן, והאם יש ריח שרוף או ניצוצות?',
        timestamp: '2026-12-14T14:10:30.000Z',
        askedSlotKey: 'power_or_breaker',
      },
      {
        id: 'm-1041-3',
        sender: 'tenant',
        text: 'אין ריח שרוף ואין ניצוצות. כשהדוד לבד זה מחזיק בערך עשר דקות ואז לפעמים קופץ, ועם המזגן זה קופץ מיד.',
        timestamp: '2026-12-14T14:12:00.000Z',
      },
      {
        id: 'm-1041-4',
        sender: 'assistant',
        text: 'פנייה מספר 1041 נקלטה בקטגוריית חשמל והועברה לבדיקת צוות ניהול הפניות בהדמיה. לא הוזמן ביקור.',
        timestamp: '2026-12-14T14:12:30.000Z',
      },
    ],
    triage: {
      category: 'חשמל',
      urgency: 'high',
      proposedTrade: 'חשמלאי',
      reason:
        'נפילת מפסק בעומס משותף מרמזת על בעיית עומס בלוח או זליגת זרם מדוד המים.',
      missingDetails: [],
      clarificationQuestion: null,
      nextSlotKey: null,
      isRoutineAutoRoutable: false,
      isActiveEmergency: false,
      usedFallback: false,
      source: 'seed_demo',
      escalationReason: 'העברה לבדיקת דנה ולאחר מכן לאורי עקב התלבטות בין חשמלאי לטכנאי דוד שמש',
      staffRiskFlags: [
        'היסטוריית יחידה רלוונטית לצוות בלבד (חוזה פעיל (דירה 7), לפני 4 חודשים): החלפת תרמוסטט וגוף חימום בדוד [טכנאי דוד שמש]',
      ],
    },
    danaNote:
      'הדיירת מדווחת שהמפסק קופץ מיידית כשדוד ומזגן יחד, אבל גם כשהדוד לבד הוא קופץ אחרי כ-10 דקות. בהיסטוריה של דירה 7 הוחלף גוף חימום לפני 4 חודשים. מתלבטת אם לשלוח חשמלאי לבדיקת הלוח והממסר או טכנאי דוד שמש לבדיקת זליגה בגוף החימום כדי לא לבזבז ביקור כפול.',
    danaEscalatedAt: '2026-12-14T14:35:00.000Z',
    oriAiAnalysis: null,
    finalTrade: null,
    decisionReason: null,
    decidedBy: null,
    decidedAt: null,
    auditTrail: [
      {
        id: 'audit-1041-1',
        timestamp: '2026-12-14T14:12:30.000Z',
        actor: 'מערכת AI',
        action: 'קליטה והעברה לבדיקת דנה',
        fromStatus: 'needs_clarification',
        toStatus: 'pending_dana',
        initialSuggestion: 'חשמלאי',
        finalTrade: null,
        note: 'נפילת מפסק בין לוח החשמל לדוד המים.',
      },
      {
        id: 'audit-1041-2',
        timestamp: '2026-12-14T14:35:00.000Z',
        actor: 'דנה · ניהול פניות',
        action: 'העברה להכרעת מנהל חריגים (אורי)',
        fromStatus: 'pending_dana',
        toStatus: 'pending_ori',
        initialSuggestion: 'חשמלאי',
        finalTrade: null,
        note: 'התלבטות בין חשמלאי לטכנאי דוד שמש עקב החלפת גוף חימום לפני 4 חודשים.',
      },
    ],
  };

  return {
    tickets: [ticket1042, ticket1041, ticket1038OldLease],
    propertyHistory,
    nextTicketId: 1043,
  };
}

/**
 * Deterministic public WhatsApp notification appended ONCE when Dana or Ori routes a ticket manually.
 * Never includes internal staff notes, decisionReason, risk flags, or property history.
 */
export function buildManualRoutingPublicMessage(
  ticket: Pick<Ticket, 'id' | 'triage'>,
  finalTrade: string
): string {
  const safeCategory = sanitizePublicCategory(ticket.triage.category);
  return `פנייה #${ticket.id} (${safeCategory}): נותבה בהצלחה אל ${finalTrade}. הסטטוס: נותב בהצלחה בהדמיה. לא הוזמן ביקור.`;
}

export function routeTicketWithTenantNotification(
  ticket: Ticket,
  params: {
    actor: 'דנה · ניהול פניות' | 'אורי · ניהול חריגים';
    finalTrade: string;
    decisionReason: string;
    nowIso?: string;
  }
): Ticket {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const routingMsgId = `msg-route-${ticket.id}`;
  const alreadyHasRoutingNotification = ticket.messages.some(
    (m) => m.id === routingMsgId || m.kind === 'routing_update'
  );

  const notificationMsg: ChatMessage = {
    id: routingMsgId,
    sender: 'system',
    text: buildManualRoutingPublicMessage(ticket, params.finalTrade),
    timestamp: nowIso,
    kind: 'routing_update',
  };

  const nextMessages = alreadyHasRoutingNotification
    ? ticket.messages
    : [...ticket.messages, notificationMsg];

  const actionText =
    params.actor === 'אורי · ניהול חריגים'
      ? `הכרעת מנהל וניתוב בהצלחה אל ${params.finalTrade}`
      : `ניתוב בהצלחה אל ${params.finalTrade}`;

  const transitioned = transitionTicketStatus(
    ticket,
    'approved_dispatch',
    {
      actor: params.actor,
      action: actionText,
      initialSuggestion: ticket.triage.proposedTrade,
      finalTrade: params.finalTrade,
      note: params.decisionReason,
    },
    {
      finalTrade: params.finalTrade,
      decisionReason: params.decisionReason,
      decidedBy: params.actor,
      decidedAt: nowIso,
      routedAt: nowIso,
      messages: nextMessages,
    }
  );

  return {
    ...transitioned,
    updatedAt: nowIso,
    auditTrail: transitioned.auditTrail.map((entry, idx) =>
      idx === transitioned.auditTrail.length - 1 ? { ...entry, timestamp: nowIso } : entry
    ),
  };
}

const KNOWN_LOCATIONS_ORDERED = [
  'תקרת הסלון',
  'תקרת המטבח',
  'תקרת האמבטיה',
  'כיור המטבח',
  'כיור האמבטיה',
  'לוח החשמל',
  'לוח חשמל',
  'חדר השינה',
  'חדר שינה',
  'סלון',
  'מטבח',
  'אמבטיה',
  'מקלחת',
  'שירותים',
  'מרפסת',
  'תקרה',
] as const;

function stripBoilerplateForSummary(text: string): string {
  return text
    .replace(/^(היי|שלום|אהלן|בוקר טוב|ערב טוב)[,!.\s]*/i, '')
    .replace(
      /(רק\s*)?(אתמול|שלשום|השבוע|היום)?\s*(נכנסתי|עברתי)\s*(לדירה|הביתה)?[.!,\s-]*/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function extractGroundedOnset(tenantTexts: string[]): string | null {
  const joined = tenantTexts.map((t) => stripBoilerplateForSummary(t)).join(' · ');
  const match = joined.match(
    /(אחרי\s*הגשם\s*האחרון|לאחר\s*הגשם(?:\s*האחרון)?|מאתמול\s*בערב|מהבוקר|מהערב|מהלילה|מאתמול|שלשום|כבר\s*\d+\s*(?:דקות|שעה|שעות|ימים)|כבר\s*שעתיים|לפני\s*\d+\s*(?:דקות|שעות|ימים)|בעת\s*הפעלת[^,.·]+|בכל\s*פעם\s*ש[^,.·]+)/i
  );
  return match ? match[0].trim() : null;
}

/**
 * Builds a compact, uniform Hebrew bullet summary strictly from the CURRENT ticket conversation
 * (including follow-up tenant answers). Never invents dates/locations, never uses unrelated
 * property history, staff notes, or AI speculation.
 */
export function buildCurrentConversationSummary(
  ticket: Pick<Ticket, 'title' | 'messages' | 'intakeFacts' | 'triage'>
): ConversationBulletSummary {
  const tenantMessages = ticket.messages.filter((m) => m.sender === 'tenant');
  const tenantTexts = tenantMessages.map((m) => m.text);
  const literal = sanitizeLiteralExtractedFacts(ticket.intakeFacts ?? {}, tenantTexts);

  const firstCleaned = tenantTexts.length > 0 ? stripBoilerplateForSummary(tenantTexts[0]) : '';
  const issueRaw = firstCleaned || stripBoilerplateForSummary(ticket.title);
  const issue = issueRaw
    ? issueRaw.length > 82
      ? `${issueRaw.slice(0, 79).trimEnd()}...`
      : issueRaw
    : 'לא ידוע';

  const combinedCleaned = tenantTexts.map((t) => stripBoilerplateForSummary(t)).join(' ');
  const matchedLocation =
    literal.location ||
    KNOWN_LOCATIONS_ORDERED.find((loc) => combinedCleaned.includes(loc)) ||
    null;
  const location = matchedLocation ?? 'לא צוין';

  const onset = literal.timingOrTrigger || extractGroundedOnset(tenantTexts) || 'לא צוין';

  const followUps = tenantTexts
    .slice(1)
    .map((t) => stripBoilerplateForSummary(t))
    .filter((t) => t.length > 0);
  const mediaCount = ticket.messages.filter((m) => Boolean(m.attachment)).length;
  const mediaNote = mediaCount > 0 ? `צורפה מדיה (${mediaCount})` : null;

  const activeParts: string[] = [];
  if (literal.activeLeakOrPower) {
    activeParts.push(literal.activeLeakOrPower);
  }
  for (const fu of followUps) {
    if (!literal.activeLeakOrPower || !fu.includes(literal.activeLeakOrPower)) {
      activeParts.push(fu.length > 85 ? `${fu.slice(0, 82).trimEnd()}...` : fu);
    }
  }
  if (mediaNote) {
    activeParts.push(mediaNote);
  }
  const activeSeverity =
    activeParts.length > 0 ? activeParts.slice(0, 2).join(' · ') : 'לא צוין';

  // Keep missing info strictly grounded in conversation gaps (strip internal history/lease references)
  const safeMissing = (ticket.triage.missingDetails ?? []).filter(
    (item) => !/((?:מ|ב|ל|ה)?חוזה\s*(?:ה)?קודם|היסטורי|שוכר\s*(?:ה)?קודם|דגל|צוות)/i.test(item)
  );
  const missingInfo =
    safeMissing.length > 0
      ? safeMissing.join(' · ')
      : ticket.triage.clarificationQuestion
        ? ticket.triage.clarificationQuestion
        : 'אין פרטים חסרים מהשיחה';

  return {
    issue,
    location,
    onset,
    activeSeverity,
    missingInfo,
  };
}

export function isTicketRoutedStatus(status: TicketStatus): boolean {
  return (
    status === 'auto_routed' ||
    status === 'approved_dispatch' ||
    status === 'emergency_escalated'
  );
}

export function getTicketAttributionIso(ticket: Ticket): string {
  if (isTicketRoutedStatus(ticket.status)) {
    return ticket.routedAt ?? ticket.decidedAt ?? ticket.updatedAt ?? ticket.createdAt;
  }
  return ticket.createdAt;
}

export function getTicketYearMonth(ticket: Ticket): string {
  const iso = getTicketAttributionIso(ticket);
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso.slice(0, 7);
  }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      year: 'numeric',
      month: '2-digit',
      timeZone: 'Asia/Jerusalem',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value;
    const month = parts.find((p) => p.type === 'month')?.value;
    if (year && month) return `${year}-${month}`;
  } catch {
    // Fallback to UTC prefix
  }
  return iso.slice(0, 7);
}

const HEBREW_MONTHS = [
  'ינואר',
  'פברואר',
  'מרץ',
  'אפריל',
  'מאי',
  'יוני',
  'יולי',
  'אוגוסט',
  'ספטמבר',
  'אוקטובר',
  'נובמבר',
  'דצמבר',
];

export function formatHebrewYearMonth(ym: string): string {
  if (ym === 'all') return 'כל התקופה';
  const match = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!match) return ym;
  const monthIdx = Number(match[2]) - 1;
  const monthName = HEBREW_MONTHS[monthIdx] ?? match[2];
  return `${monthName} ${match[1]}`;
}

export function getAvailableMonths(tickets: Ticket[]): string[] {
  const months = new Set<string>();
  for (const t of tickets) {
    const ym = getTicketYearMonth(t);
    if (/^\d{4}-\d{2}$/.test(ym)) {
      months.add(ym);
    }
  }
  return Array.from(months).sort((a, b) => b.localeCompare(a));
}

export type RoutingActorBucket = 'auto' | 'dana' | 'ori' | 'emergency' | 'pending';

export function getTicketRoutingActorBucket(ticket: Ticket): RoutingActorBucket {
  if (!isTicketRoutedStatus(ticket.status)) {
    return 'pending';
  }
  if (ticket.status === 'emergency_escalated') {
    return 'emergency';
  }
  if (ticket.status === 'auto_routed') {
    return 'auto';
  }
  if (ticket.decidedBy?.includes('אורי')) {
    return 'ori';
  }
  return 'dana';
}

export function saveTicketQualityReview(
  ticket: Ticket,
  reviewInput: {
    classificationVerdict: ReviewVerdict;
    routingVerdict: ReviewVerdict;
    note: string;
  },
  nowIso: string = new Date().toISOString()
): Ticket {
  const isUnreviewed =
    reviewInput.classificationVerdict === 'unreviewed' &&
    reviewInput.routingVerdict === 'unreviewed';

  const qualityReview: QualityReview = {
    classificationVerdict: reviewInput.classificationVerdict,
    routingVerdict: reviewInput.routingVerdict,
    note: reviewInput.note.trim(),
    reviewedAt: isUnreviewed ? null : nowIso,
    reviewedBy: 'אורי · ניהול חריגים',
  };

  const verdictLabel = (v: ReviewVerdict) =>
    v === 'correct' ? 'תקין' : v === 'incorrect' ? 'שגוי' : 'לא נבדק';

  const auditEntry: AuditEntry = {
    id: `audit-qa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    actor: 'אורי · ניהול חריגים',
    action: 'תיעוד בקרת איכות מנהל',
    fromStatus: ticket.status,
    toStatus: ticket.status,
    initialSuggestion: ticket.triage.proposedTrade,
    finalTrade: ticket.finalTrade,
    note: `סיווג: ${verdictLabel(reviewInput.classificationVerdict)} | ניתוב: ${verdictLabel(reviewInput.routingVerdict)}${reviewInput.note.trim() ? ` · ${reviewInput.note.trim()}` : ''}`,
  };

  return {
    ...ticket,
    qualityReview,
    auditTrail: [...ticket.auditTrail, auditEntry],
  };
}

export interface MonthlyOversightStats {
  period: string;
  filteredTickets: Ticket[];
  total: number;
  routedCount: number;
  autoRoutedCount: number;
  manualRoutedCount: number;
  emergencyCount: number;
  pendingCount: number;
  byCategory: Array<{ label: string; count: number }>;
  byTrade: Array<{ label: string; count: number }>;
  byActor: Array<{ key: RoutingActorBucket; label: string; count: number }>;
  quality: {
    routedTotal: number;
    reviewedCount: number;
    unreviewedCount: number;
    classificationReviewed: number;
    classificationIncorrect: number;
    routingReviewed: number;
    routingIncorrect: number;
    measuredErrorCases: number;
  };
}

export function computeMonthlyOversightStats(
  tickets: Ticket[],
  period: string | 'all'
): MonthlyOversightStats {
  const filteredTickets =
    period === 'all' ? tickets : tickets.filter((t) => getTicketYearMonth(t) === period);

  let routedCount = 0;
  let autoRoutedCount = 0;
  let manualRoutedCount = 0;
  let emergencyCount = 0;
  let pendingCount = 0;

  const categoryMap = new Map<string, number>();
  const tradeMap = new Map<string, number>();
  const actorCounts: Record<RoutingActorBucket, number> = {
    auto: 0,
    dana: 0,
    ori: 0,
    emergency: 0,
    pending: 0,
  };

  let reviewedCount = 0;
  let classificationReviewed = 0;
  let classificationIncorrect = 0;
  let routingReviewed = 0;
  let routingIncorrect = 0;
  let measuredErrorCases = 0;

  for (const t of filteredTickets) {
    const safeCat = sanitizePublicCategory(t.triage.category);
    categoryMap.set(safeCat, (categoryMap.get(safeCat) ?? 0) + 1);

    const actor = getTicketRoutingActorBucket(t);
    actorCounts[actor] += 1;

    if (isTicketRoutedStatus(t.status)) {
      routedCount += 1;
      if (t.status === 'auto_routed') autoRoutedCount += 1;
      else if (t.status === 'approved_dispatch') manualRoutedCount += 1;
      else if (t.status === 'emergency_escalated') emergencyCount += 1;

      const tradeLabel = t.finalTrade ?? t.triage.proposedTrade ?? 'לא צוין';
      tradeMap.set(tradeLabel, (tradeMap.get(tradeLabel) ?? 0) + 1);

      const qr = t.qualityReview;
      const classVerdict = qr?.classificationVerdict ?? 'unreviewed';
      const routeVerdict = qr?.routingVerdict ?? 'unreviewed';
      const isReviewed = classVerdict !== 'unreviewed' || routeVerdict !== 'unreviewed';
      if (isReviewed) {
        reviewedCount += 1;
      }
      if (classVerdict !== 'unreviewed') {
        classificationReviewed += 1;
        if (classVerdict === 'incorrect') classificationIncorrect += 1;
      }
      if (routeVerdict !== 'unreviewed') {
        routingReviewed += 1;
        if (routeVerdict === 'incorrect') routingIncorrect += 1;
      }
      if (classVerdict === 'incorrect' || routeVerdict === 'incorrect') {
        measuredErrorCases += 1;
      }
    } else {
      pendingCount += 1;
    }
  }

  const byCategory = Array.from(categoryMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);

  const byTrade = Array.from(tradeMap.entries())
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);

  const byActor: Array<{ key: RoutingActorBucket; label: string; count: number }> = [
    { key: 'auto', label: 'ניתוב אוטומטי (מערכת)', count: actorCounts.auto },
    { key: 'dana', label: 'דנה · ניהול פניות', count: actorCounts.dana },
    { key: 'ori', label: 'אורי · ניהול חריגים', count: actorCounts.ori },
    { key: 'emergency', label: 'מוקד חירום (הדמיה)', count: actorCounts.emergency },
    { key: 'pending', label: 'ממתין לטיפול', count: actorCounts.pending },
  ];

  return {
    period,
    filteredTickets,
    total: filteredTickets.length,
    routedCount,
    autoRoutedCount,
    manualRoutedCount,
    emergencyCount,
    pendingCount,
    byCategory,
    byTrade,
    byActor,
    quality: {
      routedTotal: routedCount,
      reviewedCount,
      unreviewedCount: routedCount - reviewedCount,
      classificationReviewed,
      classificationIncorrect,
      routingReviewed,
      routingIncorrect,
      measuredErrorCases,
    },
  };
}

export function generateRuleBasedAnalyticsRecommendations(
  stats: MonthlyOversightStats
): AnalyticsRecommendationsResult {
  const recommendations: AnalyticsRecommendationItem[] = [];

  if (stats.total === 0 || stats.routedCount === 0) {
    return {
      recommendations: [],
      usedFallback: true,
      source: 'גיבוי מקומי',
      generatedAt: new Date().toISOString(),
      period: stats.period,
      emptyReason: 'אין מספיק נתונים בתקופה זו להפקת תובנות תחזוקה.',
    };
  }

  // 1. Check quality review errors
  if (stats.quality.measuredErrorCases > 0 && stats.quality.reviewedCount > 0) {
    const errorPct = Math.round(
      (stats.quality.measuredErrorCases / stats.quality.reviewedCount) * 100
    );
    recommendations.push({
      title: 'הידוק דיוק הניתוב הראשוני',
      metricReference: `${stats.quality.measuredErrorCases} מתוך ${stats.quality.reviewedCount} פניות שנבדקו (${errorPct}%) סומנו כשגויות`,
      actionableRecommendation:
        'מומלץ לחדד את קריטריוני המיון בין בעלי המקצוע בתקלות מורכבות (כגון איתור נזילות מול איטום) בטרם אישור הניתוב.',
    });
  } else if (stats.quality.unreviewedCount > 0) {
    recommendations.push({
      title: 'השלמת בקרת איכות מדגמית',
      metricReference: `${stats.quality.unreviewedCount} פניות שנותבו בתקופה זו טרם נבדקו בבקרה`,
      actionableRecommendation:
        'מומלץ לבצע בדיקת איכות מדגמית לכל הפחות על 20% מהפניות שנותבו בהצלחה לווידוא התאמת בעל המקצוע.',
    });
  }

  // 2. Check dominant category volume
  if (stats.byCategory.length > 0) {
    const topCat = stats.byCategory[0];
    const catPct = Math.round((topCat.count / stats.total) * 100);
    if (topCat.count >= 2 || catPct >= 40) {
      recommendations.push({
        title: `היערכות תפעולית ל${topCat.label}`,
        metricReference: `${topCat.count} פניות (${catPct}% מכלל הפניות) בקטגוריית ${topCat.label}`,
        actionableRecommendation: `ריכוז הפניות הגבוה בקטגוריית ${topCat.label} מצריך תיאום הסכם שירות זמין מול ספק מוביל להבטחת זמני תגובה נאותים.`,
      });
    }
  }

  // 3. Routing distribution (Automation vs Manual)
  if (stats.autoRoutedCount > 0) {
    const autoPct = Math.round((stats.autoRoutedCount / stats.routedCount) * 100);
    recommendations.push({
      title: 'יעילות ניתוב אוטומטי',
      metricReference: `${stats.autoRoutedCount} מתוך ${stats.routedCount} ניתובים (${autoPct}%) בוצעו אוטומטית`,
      actionableRecommendation:
        'הניתוב האוטומטי חוסך זמן טיפול לדנה; מומלץ להמשיך להרחיב תבניות לתקלות שגרתיות וחד-משמעיות נוספות.',
    });
  } else if (stats.pendingCount > 0) {
    recommendations.push({
      title: 'קיצור זמן ההמתנה בתור',
      metricReference: `${stats.pendingCount} פניות ממתינות כעת לטיפול בתקופה זו`,
      actionableRecommendation:
        'מומלץ לקבוע זמני סבב קבועים (בוקר וצהריים) לבדיקת תור הפניות של דנה למניעת עיכוב במענה לדיירים.',
    });
  }

  return {
    recommendations: recommendations.slice(0, 3),
    usedFallback: true,
    source: 'גיבוי מקומי',
    generatedAt: new Date().toISOString(),
    period: stats.period,
  };
}


