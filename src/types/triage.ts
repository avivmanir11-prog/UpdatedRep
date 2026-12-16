export type DemoMode = 'whatsapp' | 'staff';
export type StaffRole = 'dana' | 'ori';
export type RoleView = 'tenant' | 'dana' | 'ori';

export type ReviewVerdict = 'unreviewed' | 'correct' | 'incorrect';

export interface QualityReview {
  classificationVerdict: ReviewVerdict;
  routingVerdict: ReviewVerdict;
  note: string;
  reviewedAt: string | null;
  reviewedBy: string;
}

export interface ConversationBulletSummary {
  issue: string;
  location: string;
  onset: string;
  activeSeverity: string;
  missingInfo: string;
}

export interface AnalyticsRecommendationItem {
  title: string;
  metricReference: string;
  actionableRecommendation: string;
}

export interface AnalyticsRecommendationsResult {
  recommendations: AnalyticsRecommendationItem[];
  usedFallback: boolean;
  source: 'gemini' | 'גיבוי מקומי';
  generatedAt: string;
  period: string;
  emptyReason?: string;
}

export type TicketStatus =
  | 'needs_clarification'
  | 'auto_routed'
  | 'pending_dana'
  | 'pending_ori'
  | 'approved_dispatch'
  | 'emergency_escalated';

export type UrgencyLevel = 'low' | 'medium' | 'high' | 'critical';

export const TRADE_OPTIONS = [
  'אינסטלטור',
  'טכנאי תריסים',
  'טכנאי מיזוג',
  'חשמלאי',
  'איש איטום',
  'טכנאי דוד שמש',
  'קבלן גבס וצבע',
  'מאתר נזילות',
  'כונן חירום (הדמיה)',
  'בדיקה משולבת בשטח',
] as const;

export type TradeOption = (typeof TRADE_OPTIONS)[number];

export const CATEGORY_OPTIONS = [
  'אינסטלציה וצנרת',
  'תריסים וחלונות',
  'מיזוג אוויר',
  'חשמל',
  'איטום ורטיבות',
  'דוד שמש וחימום מים',
  'בינוי וגבס',
  'חירום בטיחותי',
  'כללי / לא מוגדר',
] as const;

export type CategoryOption = (typeof CATEGORY_OPTIONS)[number];

export const CLARIFICATION_SLOT_KEYS = [
  'symptom_description',
  'location',
  'active_drip',
  'after_rain_or_constant',
  'power_or_breaker',
  'ac_symptom',
  'shutter_type',
  'boiler_duration',
  'boiler_switch',
  'attach_stain_image',
  'attach_noise_video',
] as const;

export type ClarificationSlotKey = (typeof CLARIFICATION_SLOT_KEYS)[number];

export interface TenantLeaseScope {
  tenantId: string;
  leaseId: string;
  unitId: string;
  tenantName: string;
  unitAddress: string;
  isNewRenter: boolean;
}

export interface ChatAttachment {
  mediaId: string;
  kind: 'image' | 'video';
  name: string;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  // Optional transient dataUrl in memory only (never persisted to localStorage)
  dataUrl?: string;
}

export interface ChatMessage {
  id: string;
  sender: 'tenant' | 'assistant' | 'system';
  text: string;
  timestamp: string;
  attachment?: ChatAttachment;
  isEmergencyNotice?: boolean;
  askedSlotKey?: ClarificationSlotKey;
  kind?: 'clarification' | 'intake_ack' | 'routing_update' | 'duplicate_ack';
}

export interface IntakeFacts {
  symptoms: string[];
  location: string | null;
  timingOrTrigger: string | null;
  activeLeakOrPower: string | null;
  mediaFindings: string | null;
  answeredSlotKeys: ClarificationSlotKey[];
  lastAskedSlotKey: ClarificationSlotKey | null;
  userSkippedMedia: boolean;
  userRequestedHuman: boolean;
}

export interface TriageAnalysis {
  category: string;
  urgency: UrgencyLevel;
  proposedTrade: string | null;
  reason: string;
  missingDetails: string[];
  clarificationQuestion: string | null;
  nextSlotKey: ClarificationSlotKey | null;
  isRoutineAutoRoutable: boolean;
  isActiveEmergency: boolean;
  usedFallback: boolean;
  source?: 'gemini' | 'local_fallback' | 'emergency_rule' | 'seed_demo';
  fallbackReason?: string;
  escalationReason: string | null;
  staffRiskFlags: string[];
}

export interface OriAlternative {
  trade: string;
  rationale: string;
  evidenceUsed: string[];
}

export interface OriAiAnalysis {
  abstained: boolean;
  abstainReason: string | null;
  summary: string;
  alternatives: OriAlternative[];
  recommendedTrade: string | null;
  recommendationReasoning: string;
  usedFallback: boolean;
  source?: 'gemini' | 'local_fallback';
  fallbackReason?: string;
  generatedAt: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actor: 'מערכת AI' | 'מערכת גיבוי' | 'מוקד חירום (הדמיה)' | 'דנה · ניהול פניות' | 'אורי · ניהול חריגים';
  action: string;
  fromStatus: TicketStatus | null;
  toStatus: TicketStatus;
  initialSuggestion: string | null;
  finalTrade: string | null;
  note: string;
}

export interface PropertyHistoryRecord {
  id: string;
  unitId: string;
  leaseId: string;
  unitLabel: string;
  leaseLabel: string;
  dateLabel: string;
  trade: string;
  summary: string;
  notes: string;
}

export interface Ticket {
  id: number;
  tenantId: string;
  leaseId: string;
  unitId: string;
  tenantName: string;
  unitAddress: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  status: TicketStatus;
  clarificationCount: number;
  intakeFacts: IntakeFacts;
  messages: ChatMessage[];
  triage: TriageAnalysis;
  danaNote: string | null;
  danaEscalatedAt: string | null;
  oriAiAnalysis: OriAiAnalysis | null;
  finalTrade: string | null;
  decisionReason: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  routedAt?: string | null;
  qualityReview?: QualityReview | null;
  auditTrail: AuditEntry[];
}

/**
 * Strict public-only projection exposed to TenantView.
 * Never contains internal staff notes, history, risk flags, AI reasoning, or audit logs.
 */
export interface TenantPublicTicket {
  id: number;
  title: string;
  createdAt: string;
  updatedAt: string;
  status: TicketStatus;
  publicStatusLabel: string;
  publicStatusDetail: string;
  category: string;
  clarificationCount: number;
  maxClarifications: number;
  usedFallback: boolean;
  source: 'gemini' | 'local_fallback' | 'emergency_rule' | 'seed_demo';
  fallbackReason?: string;
  lastAskedSlotKey: ClarificationSlotKey | null;
  messages: ChatMessage[];
}

export interface DemoState {
  tickets: Ticket[];
  propertyHistory: PropertyHistoryRecord[];
  nextTicketId: number;
}
