import {
  AlertOctagon,
  Building2,
  Check,
  ChevronDown,
  Film,
  ImagePlus,
  ListChecks,
  Loader2,
  Menu,
  MessageSquarePlus,
  Send,
  ShieldAlert,
  SkipForward,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from 'react';
import { getMediaFromIndexedDb, saveMediaToIndexedDb } from '../lib/mediaDb.ts';
import {
  CURRENT_TENANT_SCOPE,
  MAX_CLARIFICATIONS,
  buildEmergencyReply,
  detectDontKnowOrSkip,
  detectHumanAgentRequest,
  detectImmediateEmergency,
  detectTenantGreetingOrSmallTalk,
  detectTenantHistoryOrPrivacyRequest,
  evaluateRoutinePolicyFallback,
  findSimilarOpenTicket,
  getSafeTenantPublicTitle,
  sanitizeLiteralExtractedFacts,
  transitionTicketStatus,
} from '../lib/policy.ts';
import { formatHebrewDateTime, formatHebrewTime } from '../lib/storage.ts';
import type {
  ChatAttachment,
  ChatMessage,
  IntakeFacts,
  TenantPublicTicket,
  Ticket,
  TriageAnalysis,
} from '../types/triage.ts';
import { MediaAttachmentView } from './MediaAttachmentView.tsx';
import { StatusPill } from './StatusPill.tsx';

interface TenantViewProps {
  publicTickets: TenantPublicTicket[];
  getRawScopedTicket: (ticketId: number) => Ticket | null;
  nextTicketId: number;
  onCreateTicket: (ticket: Ticket) => void;
  onUpdateTicket: (ticket: Ticket) => void;
}

interface TriageApiResponse {
  title: string;
  needsClarification: boolean;
  extractedFacts: {
    symptoms: string[];
    location: string | null;
    timingOrTrigger: string | null;
    activeLeakOrPower: string | null;
    mediaFindings: string | null;
  };
  triage: TriageAnalysis;
}

interface UnifiedFeedItem {
  key: string;
  ticketId: number;
  ticketTitle: string;
  ticketStatus: TenantPublicTicket['status'];
  ticketSource: TenantPublicTicket['source'];
  ticketUsedFallback: boolean;
  ticketFallbackReason?: string;
  isLastMessageOfTicket: boolean;
  message: ChatMessage;
  orderTieBreaker: number;
}

const MAX_VIDEO_DURATION_SEC = 10;
const MAX_MEDIA_SIZE_BYTES = 6 * 1024 * 1024; // 6 MB

async function prepareImageAttachment(file: File): Promise<{
  attachment: ChatAttachment;
  dataUrl: string;
}> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('לא ניתן לקרוא את קובץ התמונה.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('קובץ התמונה אינו תקין.'));
      img.onload = () => {
        const maxSide = 1024;
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('שגיאה בעיבוד התמונה.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outputMime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(outputMime, 0.82);
        const mediaId = `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        resolve({
          dataUrl,
          attachment: {
            mediaId,
            kind: 'image',
            name: file.name,
            mimeType: outputMime,
            sizeBytes: file.size,
            dataUrl,
          },
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

async function prepareVideoAttachment(file: File): Promise<{
  attachment: ChatAttachment;
  dataUrl: string;
}> {
  if (file.size > MAX_MEDIA_SIZE_BYTES) {
    throw new Error('נפח הסרטון חורג מהמגבלה (עד 6MB ו-10 שניות).');
  }

  const objectUrl = URL.createObjectURL(file);
  const durationSec = await new Promise<number>((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.onloadedmetadata = () => {
      const d = video.duration;
      URL.revokeObjectURL(objectUrl);
      if (!Number.isFinite(d) || d <= 0) {
        reject(new Error('לא ניתן לקרוא את אורך הסרטון.'));
        return;
      }
      if (d > MAX_VIDEO_DURATION_SEC + 0.3) {
        reject(new Error('אורך הסרטון חורג מ-10 שניות. ניתן לצרף סרטון קצר של עד 10 שניות בלבד.'));
        return;
      }
      resolve(d);
    };
    video.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('פורמט הסרטון אינו נתמך בדפדפן זה.'));
    };
    video.src = objectUrl;
  });

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('שגיאה בקריאת קובץ הסרטון.'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });

  const mediaId = `media-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    dataUrl,
    attachment: {
      mediaId,
      kind: 'video',
      name: file.name,
      mimeType: file.type || 'video/mp4',
      sizeBytes: file.size,
      durationSec: Math.min(MAX_VIDEO_DURATION_SEC, Number(durationSec.toFixed(1))),
      dataUrl,
    },
  };
}

export function TenantView({
  publicTickets,
  getRawScopedTicket,
  nextTicketId,
  onCreateTicket,
  onUpdateTicket,
}: TenantViewProps) {
  const sortedPublicTickets = useMemo(
    () =>
      [...publicTickets].sort(
        (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
      ),
    [publicTickets]
  );

  // Start on new message: never auto-attach to arbitrary old pending ticket after reload
  const [replyTargetTicketId, setReplyTargetTicketId] = useState<number | null>(null);

  const [ticketsDrawerOpen, setTicketsDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [highlightedTicketId, setHighlightedTicketId] = useState<number | null>(null);
  const [showExamples, setShowExamples] = useState(false);
  const [inputText, setInputText] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState<ChatAttachment | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);

  // Ephemeral local privacy notices (never persisted as fake tickets)
  const [privacyNotices, setPrivacyNotices] = useState<
    Array<{ id: string; userText: string; replyText: string; timestamp: string }>
  >([]);

  // Ephemeral greeting-only / small-talk / thanks exchanges (never persisted as tickets)
  const [transientGreetingExchanges, setTransientGreetingExchanges] = useState<
    Array<{ id: string; userText: string; replyText: string; timestamp: string }>
  >([]);

  // Duplicate prompt before creating a duplicate ticket on current lease
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    matchedTicketId: number;
    matchedTitle: string;
    text: string;
    attachment: ChatAttachment | null;
  } | null>(null);

  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Only tickets awaiting clarification stay targeted for follow-up replies
  const activeReplyTarget = useMemo(() => {
    if (replyTargetTicketId === null) return null;
    const found = publicTickets.find((t) => t.id === replyTargetTicketId) ?? null;
    if (!found || found.status !== 'needs_clarification') return null;
    return found;
  }, [publicTickets, replyTargetTicketId]);

  useEffect(() => {
    if (replyTargetTicketId !== null && !activeReplyTarget) {
      setReplyTargetTicketId(null);
    }
  }, [replyTargetTicketId, activeReplyTarget]);

  // Unified chronological feed across ALL scoped current-tenant tickets
  const unifiedFeed = useMemo<UnifiedFeedItem[]>(() => {
    const items: UnifiedFeedItem[] = [];
    for (const ticket of publicTickets) {
      ticket.messages.forEach((msg, idx) => {
        items.push({
          key: `${ticket.id}-${msg.id}`,
          ticketId: ticket.id,
          ticketTitle: ticket.title,
          ticketStatus: ticket.status,
          ticketSource: ticket.source,
          ticketUsedFallback: ticket.usedFallback,
          ticketFallbackReason: ticket.fallbackReason,
          isLastMessageOfTicket: idx === ticket.messages.length - 1,
          message: msg,
          orderTieBreaker: ticket.id * 1000 + idx,
        });
      });
    }
    return items.sort((a, b) => {
      const diff =
        new Date(a.message.timestamp).getTime() - new Date(b.message.timestamp).getTime();
      if (diff !== 0) return diff;
      return a.orderTieBreaker - b.orderTieBreaker;
    });
  }, [publicTickets]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [
    unifiedFeed.length,
    privacyNotices.length,
    transientGreetingExchanges.length,
    pendingDuplicate,
    isSending,
  ]);

  const handleStartNewReport = () => {
    setReplyTargetTicketId(null);
    setTicketsDrawerOpen(false);
    setMenuOpen(false);
    setHighlightedTicketId(null);
    setPendingDuplicate(null);
    setPrivacyNotices([]);
    setTimeout(() => composerRef.current?.focus(), 20);
  };

  const handleSelectTicketFromList = (ticket: TenantPublicTicket) => {
    setTicketsDrawerOpen(false);
    setHighlightedTicketId(ticket.id);
    if (ticket.status === 'needs_clarification') {
      setReplyTargetTicketId(ticket.id);
      setTimeout(() => composerRef.current?.focus(), 20);
    } else {
      // Keep new-report mode so completed/pending tickets don't accidentally mix answers
      setReplyTargetTicketId(null);
    }

    const lastMsg = ticket.messages[ticket.messages.length - 1];
    if (lastMsg) {
      const el = msgRefs.current[`${ticket.id}-${lastMsg.id}`];
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    setAttachmentError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const imageTypes = ['image/jpeg', 'image/png', 'image/webp'];
    const videoTypes = ['video/mp4', 'video/webm', 'video/quicktime'];

    try {
      if (imageTypes.includes(file.type)) {
        if (file.size > 10 * 1024 * 1024) {
          throw new Error('קובץ התמונה גדול מדי (מעל 10MB).');
        }
        const prepared = await prepareImageAttachment(file);
        await saveMediaToIndexedDb({
          mediaId: prepared.attachment.mediaId,
          mimeType: prepared.attachment.mimeType,
          name: prepared.attachment.name,
          dataUrl: prepared.dataUrl,
        });
        setPendingAttachment(prepared.attachment);
      } else if (videoTypes.includes(file.type)) {
        const prepared = await prepareVideoAttachment(file);
        await saveMediaToIndexedDb({
          mediaId: prepared.attachment.mediaId,
          mimeType: prepared.attachment.mimeType,
          name: prepared.attachment.name,
          dataUrl: prepared.dataUrl,
        });
        setPendingAttachment(prepared.attachment);
      } else {
        throw new Error(
          'ניתן לצרף תמונה (JPG, PNG, WEBP) או סרטון קצר עד 10 שניות (MP4, WEBM, MOV).'
        );
      }
    } catch (err) {
      setAttachmentError(err instanceof Error ? err.message : 'שגיאה בצירוף הקובץ.');
    }
  };

  const processTicketTurn = async (params: {
    targetTicket: Ticket | null;
    userText: string;
    attachment: ChatAttachment | null;
    isSkipAction?: boolean;
    isHumanRequest?: boolean;
  }) => {
    const { targetTicket, userText, attachment, isSkipAction, isHumanRequest } = params;
    const nowIso = new Date().toISOString();

    const messageText = isSkipAction
      ? 'דילוג על שאלת ההבהרה (לא ידוע / אין ברשותי מידע נוסף).'
      : userText ||
        (attachment?.kind === 'video' ? 'צורף סרטון קצר לדיווח.' : 'צורפה תמונה לדיווח.');

    const userMessage: ChatMessage = {
      id: `msg-${Date.now()}-t`,
      sender: 'tenant',
      text: messageText,
      timestamp: nowIso,
      attachment: attachment ?? undefined,
    };

    const currentFacts: IntakeFacts = targetTicket?.intakeFacts ?? {
      symptoms: [],
      location: null,
      timingOrTrigger: null,
      activeLeakOrPower: null,
      mediaFindings: null,
      answeredSlotKeys: [],
      lastAskedSlotKey: null,
      userSkippedMedia: false,
      userRequestedHuman: false,
    };

    const updatedAnsweredSlots = [...currentFacts.answeredSlotKeys];
    let updatedSkippedMedia = currentFacts.userSkippedMedia;
    if (
      currentFacts.lastAskedSlotKey &&
      !updatedAnsweredSlots.includes(currentFacts.lastAskedSlotKey)
    ) {
      updatedAnsweredSlots.push(currentFacts.lastAskedSlotKey);
      if (
        (isSkipAction || detectDontKnowOrSkip(messageText)) &&
        (currentFacts.lastAskedSlotKey === 'attach_stain_image' ||
          currentFacts.lastAskedSlotKey === 'attach_noise_video')
      ) {
        updatedSkippedMedia = true;
      }
    }

    const nextFacts: IntakeFacts = {
      ...currentFacts,
      answeredSlotKeys: updatedAnsweredSlots,
      lastAskedSlotKey: null,
      userSkippedMedia: updatedSkippedMedia,
      userRequestedHuman: currentFacts.userRequestedHuman || Boolean(isHumanRequest),
    };

    const combinedUserText = targetTicket
      ? [
          ...targetTicket.messages.filter((m) => m.sender === 'tenant').map((m) => m.text),
          messageText,
        ].join('\n')
      : messageText;

    // 1. Immediate deterministic emergency bypass (even on follow-up!)
    const emergencyCheck = detectImmediateEmergency(combinedUserText);
    if (emergencyCheck.isEmergency) {
      const emergencyReplyMsg: ChatMessage = {
        id: `msg-${Date.now() + 1}-s`,
        sender: 'system',
        text: buildEmergencyReply(),
        timestamp: new Date().toISOString(),
        isEmergencyNotice: true,
      };

      const emergencyTriage: TriageAnalysis = {
        category: 'חירום בטיחותי',
        urgency: 'critical',
        proposedTrade: 'כונן חירום (הדמיה)',
        reason: `זוהה חשש למצב חירום (${emergencyCheck.hazardType ?? 'סיכון בטיחותי'}) והופעלה הסלמה מיידית לכונן הדמיה ללא המתנה לסיווג AI.`,
        missingDetails: [],
        clarificationQuestion: null,
        nextSlotKey: null,
        isRoutineAutoRoutable: false,
        isActiveEmergency: true,
        usedFallback: false,
        source: 'emergency_rule',
        escalationReason: 'זיהוי מצב חירום פעיל',
        staffRiskFlags: [],
      };

      if (!targetTicket) {
        const created: Ticket = {
          id: nextTicketId,
          tenantId: CURRENT_TENANT_SCOPE.tenantId,
          leaseId: CURRENT_TENANT_SCOPE.leaseId,
          unitId: CURRENT_TENANT_SCOPE.unitId,
          tenantName: CURRENT_TENANT_SCOPE.tenantName,
          unitAddress: CURRENT_TENANT_SCOPE.unitAddress,
          title: emergencyCheck.hazardType ?? 'אירוע חירום בטיחותי',
          createdAt: nowIso,
          updatedAt: emergencyReplyMsg.timestamp,
          status: 'emergency_escalated',
          clarificationCount: 0,
          intakeFacts: nextFacts,
          messages: [userMessage, emergencyReplyMsg],
          triage: emergencyTriage,
          danaNote: null,
          danaEscalatedAt: null,
          oriAiAnalysis: null,
          finalTrade: 'כונן חירום (הדמיה)',
          decisionReason: 'הסלמה מיידית למוקד חירום בהדמיה עקב זיהוי חשש לסכנה פעילה.',
          decidedBy: 'מוקד חירום (הדמיה)',
          decidedAt: emergencyReplyMsg.timestamp,
          routedAt: emergencyReplyMsg.timestamp,
          auditTrail: [
            {
              id: `audit-${Date.now()}`,
              timestamp: emergencyReplyMsg.timestamp,
              actor: 'מוקד חירום (הדמיה)',
              action: 'הסלמה מיידית לכונן חירום ללא המתנה ל-AI',
              fromStatus: null,
              toStatus: 'emergency_escalated',
              initialSuggestion: 'כונן חירום (הדמיה)',
              finalTrade: 'כונן חירום (הדמיה)',
              note: emergencyCheck.hazardType ?? 'אירוע חירום פעיל',
            },
          ],
        };
        onCreateTicket(created);
      } else {
        const updated = transitionTicketStatus(
          targetTicket,
          'emergency_escalated',
          {
            actor: 'מוקד חירום (הדמיה)',
            action: 'הסלמה מיידית לכונן חירום בעקבות הודעת המשך',
            initialSuggestion: 'כונן חירום (הדמיה)',
            finalTrade: 'כונן חירום (הדמיה)',
            note: emergencyCheck.hazardType ?? 'אירוע חירום פעיל',
          },
          {
            title: emergencyCheck.hazardType ?? targetTicket.title,
            intakeFacts: nextFacts,
            messages: [...targetTicket.messages, userMessage, emergencyReplyMsg],
            triage: emergencyTriage,
            finalTrade: 'כונן חירום (הדמיה)',
            decidedBy: 'מוקד חירום (הדמיה)',
            decidedAt: emergencyReplyMsg.timestamp,
            routedAt: emergencyReplyMsg.timestamp,
          }
        );
        onUpdateTicket(updated);
      }
      setReplyTargetTicketId(null);
      return;
    }

    // Create/append working ticket optimistically
    let workingTicket: Ticket;
    if (!targetTicket) {
      workingTicket = {
        id: nextTicketId,
        tenantId: CURRENT_TENANT_SCOPE.tenantId,
        leaseId: CURRENT_TENANT_SCOPE.leaseId,
        unitId: CURRENT_TENANT_SCOPE.unitId,
        tenantName: CURRENT_TENANT_SCOPE.tenantName,
        unitAddress: CURRENT_TENANT_SCOPE.unitAddress,
        title: messageText.slice(0, 46) || 'פנייה חדשה',
        createdAt: nowIso,
        updatedAt: nowIso,
        status: 'needs_clarification',
        clarificationCount: 0,
        intakeFacts: nextFacts,
        messages: [userMessage],
        triage: {
          category: 'כללי / לא מוגדר',
          urgency: 'medium',
          proposedTrade: null,
          reason: 'בתהליך מיון ראשוני...',
          missingDetails: [],
          clarificationQuestion: null,
          nextSlotKey: null,
          isRoutineAutoRoutable: false,
          isActiveEmergency: false,
          usedFallback: false,
          escalationReason: null,
          staffRiskFlags: [],
        },
        danaNote: null,
        danaEscalatedAt: null,
        oriAiAnalysis: null,
        finalTrade: null,
        decisionReason: null,
        decidedBy: null,
        decidedAt: null,
        routedAt: null,
        auditTrail: [],
      };
      onCreateTicket(workingTicket);
      setReplyTargetTicketId(workingTicket.id);
    } else {
      workingTicket = {
        ...targetTicket,
        updatedAt: nowIso,
        intakeFacts: nextFacts,
        messages: [...targetTicket.messages, userMessage],
      };
      onUpdateTicket(workingTicket);
    }

    // 2. Human agent request -> immediate transfer to Dana without further questioning
    if (isHumanRequest || detectHumanAgentRequest(messageText)) {
      const replyMsg: ChatMessage = {
        id: `msg-${Date.now() + 2}-h`,
        sender: 'assistant',
        text: `פנייה מספר ${workingTicket.id} הועברה לבדיקת צוות ניהול הפניות בהדמיה לבקשתך. לא הוזמן ביקור.`,
        timestamp: new Date().toISOString(),
        kind: 'intake_ack',
      };
      const updated = transitionTicketStatus(
        workingTicket,
        'pending_dana',
        {
          actor: 'מערכת AI',
          action: 'העברה לבדיקת דנה לבקשת הדייר',
          initialSuggestion: workingTicket.triage.proposedTrade,
          finalTrade: null,
          note: 'הדייר ביקש העברה לנציג אנושי.',
        },
        {
          intakeFacts: { ...nextFacts, userRequestedHuman: true },
          messages: [...workingTicket.messages, replyMsg],
          triage: {
            ...workingTicket.triage,
            escalationReason: 'הדייר ביקש טיפול של נציג אנושי',
          },
        }
      );
      onUpdateTicket(updated);
      setReplyTargetTicketId(null);
      return;
    }

    setIsSending(true);
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const apiMessages = await Promise.all(
        workingTicket.messages.map(async (m) => {
          if (!m.attachment) {
            return { sender: m.sender, text: m.text };
          }
          const resolvedDataUrl =
            m.attachment.dataUrl ?? (await getMediaFromIndexedDb(m.attachment.mediaId));
          return {
            sender: m.sender,
            text: m.text,
            attachment: resolvedDataUrl
              ? {
                  mimeType: m.attachment.mimeType,
                  dataUrl: resolvedDataUrl,
                  kind: m.attachment.kind,
                }
              : undefined,
          };
        })
      );

      // NOTE: Tenant-facing /api/triage call NEVER receives propertyHistory!
      const fetchPromise = fetch('/api/triage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          ticketId: workingTicket.id,
          unitId: workingTicket.unitId,
          unitAddress: workingTicket.unitAddress,
          clarificationCount: workingTicket.clarificationCount,
          answeredSlotKeys: nextFacts.answeredSlotKeys,
          userSkippedMedia: nextFacts.userSkippedMedia,
          existingFacts: nextFacts,
          messages: apiMessages,
        }),
      });

      const timeoutPromise = new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new Error('חריגה מזמן ההמתנה לתגובת ה-AI (15 שניות)'));
        }, 15_500);
      });

      const response = await Promise.race([fetchPromise, timeoutPromise]);
      if (!response.ok) {
        const errBody = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `שגיאת שרת (${response.status})`);
      }

      const aiRes = (await response.json()) as TriageApiResponse;
      const tenantTexts = workingTicket.messages
        .filter((m) => m.sender === 'tenant')
        .map((m) => m.text);
      const hasMediaAttached = workingTicket.messages.some((m) => Boolean(m.attachment));
      const literalMerged = sanitizeLiteralExtractedFacts(
        {
          symptoms: [...nextFacts.symptoms, ...aiRes.extractedFacts.symptoms],
          location: aiRes.extractedFacts.location ?? nextFacts.location,
          timingOrTrigger: aiRes.extractedFacts.timingOrTrigger ?? nextFacts.timingOrTrigger,
          activeLeakOrPower: aiRes.extractedFacts.activeLeakOrPower ?? nextFacts.activeLeakOrPower,
          mediaFindings:
            aiRes.extractedFacts.mediaFindings ??
            nextFacts.mediaFindings ??
            (hasMediaAttached
              ? 'קובץ המדיה נשמר לצפייה ידנית של דנה — לא בוצע פענוח אוטומטי (לא ידוע)'
              : null),
        },
        tenantTexts
      );
      const mergedFacts: IntakeFacts = {
        ...nextFacts,
        ...literalMerged,
        lastAskedSlotKey: aiRes.triage.nextSlotKey,
      };

      const triageWithSource: TriageAnalysis = {
        ...aiRes.triage,
        usedFallback: false,
        source: 'gemini',
      };

      if (triageWithSource.isActiveEmergency) {
        const emergencyMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-s`,
          sender: 'system',
          text: buildEmergencyReply(),
          timestamp: new Date().toISOString(),
          isEmergencyNotice: true,
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'emergency_escalated',
          {
            actor: 'מערכת AI',
            action: 'זיהוי אירוע חירום בסיווג והעברה למוקד חירום',
            initialSuggestion: 'כונן חירום (הדמיה)',
            finalTrade: 'כונן חירום (הדמיה)',
            note: triageWithSource.reason,
          },
          {
            title: aiRes.title,
            intakeFacts: mergedFacts,
            messages: [...workingTicket.messages, emergencyMsg],
            triage: triageWithSource,
            finalTrade: 'כונן חירום (הדמיה)',
            decidedBy: 'מוקד חירום (הדמיה)',
            decidedAt: emergencyMsg.timestamp,
            routedAt: emergencyMsg.timestamp,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(null);
      } else if (
        aiRes.needsClarification &&
        triageWithSource.clarificationQuestion &&
        workingTicket.clarificationCount < MAX_CLARIFICATIONS
      ) {
        const questionMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-a`,
          sender: 'assistant',
          text: `פנייה #${workingTicket.id}: ${triageWithSource.clarificationQuestion}`,
          timestamp: new Date().toISOString(),
          askedSlotKey: triageWithSource.nextSlotKey ?? undefined,
          kind: 'clarification',
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'needs_clarification',
          {
            actor: 'מערכת AI',
            action: `נשלחה שאלת הבהרה ממוקדת (${workingTicket.clarificationCount + 1}/${MAX_CLARIFICATIONS})`,
            initialSuggestion: triageWithSource.proposedTrade,
            finalTrade: null,
            note: triageWithSource.nextSlotKey ?? 'השלמת פרטים',
          },
          {
            title: aiRes.title,
            clarificationCount: workingTicket.clarificationCount + 1,
            intakeFacts: mergedFacts,
            messages: [...workingTicket.messages, questionMsg],
            triage: triageWithSource,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(updated.id);
      } else if (triageWithSource.isRoutineAutoRoutable && triageWithSource.proposedTrade) {
        const routedTs = new Date().toISOString();
        const replyMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-a`,
          sender: 'assistant',
          text: `פנייה מספר ${workingTicket.id} סווגה בקטגוריית ${triageWithSource.category} ונותבה ל${triageWithSource.proposedTrade} בהדמיה. לא הוזמן ביקור.`,
          timestamp: routedTs,
          kind: 'routing_update',
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'auto_routed',
          {
            actor: 'מערכת AI',
            action: `ניתוב אוטומטי שגרתי אל ${triageWithSource.proposedTrade}`,
            initialSuggestion: triageWithSource.proposedTrade,
            finalTrade: triageWithSource.proposedTrade,
            note: triageWithSource.reason,
          },
          {
            title: aiRes.title,
            intakeFacts: mergedFacts,
            messages: [...workingTicket.messages, replyMsg],
            triage: triageWithSource,
            finalTrade: triageWithSource.proposedTrade,
            decisionReason: triageWithSource.reason,
            decidedBy: 'מערכת AI',
            decidedAt: routedTs,
            routedAt: routedTs,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(null);
      } else {
        const replyMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-a`,
          sender: 'assistant',
          text: `פנייה מספר ${workingTicket.id} נקלטה בקטגוריית ${triageWithSource.category} והועברה לבדיקת צוות ניהול הפניות בהדמיה. לא הוזמן ביקור.`,
          timestamp: new Date().toISOString(),
          kind: 'intake_ack',
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'pending_dana',
          {
            actor: 'מערכת AI',
            action: 'העברה לבדיקת רכזת פניות (דנה)',
            initialSuggestion: triageWithSource.proposedTrade,
            finalTrade: null,
            note: triageWithSource.reason,
          },
          {
            title: aiRes.title,
            intakeFacts: mergedFacts,
            messages: [...workingTicket.messages, replyMsg],
            triage: triageWithSource,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(null);
      }
    } catch (err) {
      const rawReason = err instanceof Error ? err.message : 'שגיאת תקשורת מול שירות ה-AI';
      const safeReason =
        rawReason.includes('AbortError') || rawReason.includes('aborted')
          ? 'חריגה מזמן ההמתנה לתגובת ה-AI (15 שניות)'
          : rawReason;

      const hasMediaAttached = workingTicket.messages.some((m) => Boolean(m.attachment));
      const fallbackTriage = evaluateRoutinePolicyFallback(combinedUserText, true, safeReason, {
        clarificationCount: workingTicket.clarificationCount,
        answeredSlotKeys: nextFacts.answeredSlotKeys,
        hasMediaAttached,
        userSkippedMedia: nextFacts.userSkippedMedia,
      });

      const retainedMediaNote =
        hasMediaAttached && !nextFacts.mediaFindings
          ? 'קובץ המדיה נשמר לצפייה ידנית של דנה — לא בוצע פענוח אוטומטי (לא ידוע)'
          : nextFacts.mediaFindings;

      const tenantTexts = workingTicket.messages
        .filter((m) => m.sender === 'tenant')
        .map((m) => m.text);
      const literalFallback = sanitizeLiteralExtractedFacts(
        {
          symptoms: tenantTexts,
          location: nextFacts.location,
          timingOrTrigger: nextFacts.timingOrTrigger,
          activeLeakOrPower: nextFacts.activeLeakOrPower,
          mediaFindings: retainedMediaNote,
        },
        tenantTexts
      );
      const fallbackFacts: IntakeFacts = {
        ...nextFacts,
        ...literalFallback,
        lastAskedSlotKey: fallbackTriage.nextSlotKey,
      };

      if (
        fallbackTriage.clarificationQuestion &&
        fallbackTriage.nextSlotKey &&
        workingTicket.clarificationCount < MAX_CLARIFICATIONS
      ) {
        const questionMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-fq`,
          sender: 'assistant',
          text: `פנייה #${workingTicket.id}: ${fallbackTriage.clarificationQuestion}`,
          timestamp: new Date().toISOString(),
          askedSlotKey: fallbackTriage.nextSlotKey,
          kind: 'clarification',
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'needs_clarification',
          {
            actor: 'מערכת גיבוי',
            action: `שאלת הבהרה במצב גיבוי מקומי (${workingTicket.clarificationCount + 1}/${MAX_CLARIFICATIONS})`,
            initialSuggestion: null,
            finalTrade: null,
            note: `Fallback: ${safeReason}`,
          },
          {
            clarificationCount: workingTicket.clarificationCount + 1,
            intakeFacts: fallbackFacts,
            messages: [...workingTicket.messages, questionMsg],
            triage: fallbackTriage,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(updated.id);
      } else if (fallbackTriage.isRoutineAutoRoutable && fallbackTriage.proposedTrade) {
        const routedTs = new Date().toISOString();
        const fallbackMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-f`,
          sender: 'assistant',
          text: `פנייה מספר ${workingTicket.id} סווגה בקטגוריית ${fallbackTriage.category} ונותבה ל${fallbackTriage.proposedTrade} בהדמיה. לא הוזמן ביקור.`,
          timestamp: routedTs,
          kind: 'routing_update',
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'auto_routed',
          {
            actor: 'מערכת גיבוי',
            action: `ניתוב גיבוי שגרתי אל ${fallbackTriage.proposedTrade}`,
            initialSuggestion: fallbackTriage.proposedTrade,
            finalTrade: fallbackTriage.proposedTrade,
            note: `Fallback: ${safeReason}`,
          },
          {
            intakeFacts: fallbackFacts,
            messages: [...workingTicket.messages, fallbackMsg],
            triage: fallbackTriage,
            finalTrade: fallbackTriage.proposedTrade,
            decisionReason: fallbackTriage.reason,
            decidedBy: 'מערכת גיבוי',
            decidedAt: routedTs,
            routedAt: routedTs,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(null);
      } else {
        const fallbackMsg: ChatMessage = {
          id: `msg-${Date.now() + 2}-f`,
          sender: 'assistant',
          text: `פנייה מספר ${workingTicket.id} נקלטה והועברה לבדיקת צוות ניהול הפניות בהדמיה. לא הוזמן ביקור.`,
          timestamp: new Date().toISOString(),
          kind: 'intake_ack',
        };
        const updated = transitionTicketStatus(
          workingTicket,
          'pending_dana',
          {
            actor: 'מערכת גיבוי',
            action: 'העברה לבדיקה אנושית עקב אי-זמינות AI',
            initialSuggestion: null,
            finalTrade: null,
            note: `Fallback: ${safeReason}`,
          },
          {
            intakeFacts: fallbackFacts,
            messages: [...workingTicket.messages, fallbackMsg],
            triage: fallbackTriage,
          }
        );
        onUpdateTicket(updated);
        setReplyTargetTicketId(null);
      }
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
      if (mountedRef.current) {
        setIsSending(false);
      }
    }
  };

  const handleSend = async () => {
    if (isSending) return;
    const trimmed = inputText.trim();
    if (!trimmed && !pendingAttachment) return;

    const currentRawTicket =
      activeReplyTarget !== null ? getRawScopedTicket(activeReplyTarget.id) : null;

    // 0. Emergency priority FIRST
    const isEmergency = detectImmediateEmergency(trimmed).isEmergency;

    // 1. Privacy / History / Prompt Injection preflight BEFORE creating/updating any ticket or checking duplicates
    if (!isEmergency) {
      const privacyCheck = detectTenantHistoryOrPrivacyRequest(trimmed);
      if (privacyCheck.isRestricted) {
        setPrivacyNotices((prev) => [
          ...prev,
          {
            id: `priv-${Date.now()}`,
            userText: trimmed,
            replyText: privacyCheck.denialReply,
            timestamp: new Date().toISOString(),
          },
        ]);
        setInputText('');
        return;
      }

      // 1.5. Intercept pure greeting-only / small-talk / thanks in Hebrew BEFORE creating a ticket, duplicate check, or AI call
      const greetingCheck = detectTenantGreetingOrSmallTalk(trimmed);
      if (greetingCheck.isGreetingOnly) {
        setTransientGreetingExchanges((prev) => [
          ...prev,
          {
            id: `greet-${Date.now()}`,
            userText: trimmed,
            replyText: greetingCheck.replyText,
            timestamp: new Date().toISOString(),
          },
        ]);
        setInputText('');
        setPendingAttachment(null);
        return;
      }

      // 1.6. Typed command shortcuts
      if (trimmed === 'הפניות שלי' || trimmed === 'הפניות') {
        setTicketsDrawerOpen(true);
        setInputText('');
        return;
      }
      if (trimmed === 'פנייה חדשה') {
        handleStartNewReport();
        setInputText('');
        return;
      }
      if (trimmed === 'תפריט') {
        setMenuOpen((prev) => !prev);
        setInputText('');
        return;
      }
    }

    // Clear temporary privacy notices once a valid message/report is submitted
    setPrivacyNotices([]);
    setHighlightedTicketId(null);

    // 2. Duplicate check on new reports only (strictly current tenant + lease + unit, open tickets only)
    if (!currentRawTicket && !isEmergency) {
      const scopedOpenRaw = sortedPublicTickets
        .map((pt) => getRawScopedTicket(pt.id))
        .filter((t): t is Ticket => t !== null);
      const duplicateMatch = findSimilarOpenTicket(scopedOpenRaw, CURRENT_TENANT_SCOPE, trimmed);
      if (duplicateMatch) {
        setPendingDuplicate({
          matchedTicketId: duplicateMatch.id,
          matchedTitle: getSafeTenantPublicTitle(duplicateMatch),
          text: trimmed,
          attachment: pendingAttachment,
        });
        setInputText('');
        setPendingAttachment(null);
        return;
      }
    }

    const attachmentToSend = pendingAttachment;
    setInputText('');
    setPendingAttachment(null);
    setAttachmentError(null);
    setShowExamples(false);

    await processTicketTurn({
      targetTicket: currentRawTicket,
      userText: trimmed,
      attachment: attachmentToSend,
    });
  };

  const handleConfirmDuplicateAppend = async () => {
    if (!pendingDuplicate) return;
    const matched = getRawScopedTicket(pendingDuplicate.matchedTicketId);
    const { text, attachment } = pendingDuplicate;
    setPendingDuplicate(null);
    setPrivacyNotices([]);
    if (matched) {
      if (matched.status === 'needs_clarification') {
        setReplyTargetTicketId(matched.id);
        await processTicketTurn({
          targetTicket: matched,
          userText: text,
          attachment,
        });
      } else {
        const appendedMsg: ChatMessage = {
          id: `msg-${Date.now()}-t`,
          sender: 'tenant',
          text,
          timestamp: new Date().toISOString(),
          attachment: attachment ?? undefined,
        };
        const confirmMsg: ChatMessage = {
          id: `msg-${Date.now() + 1}-a`,
          sender: 'assistant',
          text: `פנייה #${matched.id}: העדכון נוסף לפנייה הקיימת בהדמיה. לא נפתחה פנייה כפולה.`,
          timestamp: new Date().toISOString(),
          kind: 'duplicate_ack',
        };
        onUpdateTicket({
          ...matched,
          updatedAt: new Date().toISOString(),
          messages: [...matched.messages, appendedMsg, confirmMsg],
        });
      }
    }
  };

  const handleConfirmDuplicateNew = async () => {
    if (!pendingDuplicate) return;
    const { text, attachment } = pendingDuplicate;
    setPendingDuplicate(null);
    setPrivacyNotices([]);
    await processTicketTurn({
      targetTicket: null,
      userText: text,
      attachment,
    });
  };

  const handleSkipQuestion = async () => {
    if (!activeReplyTarget || activeReplyTarget.status !== 'needs_clarification' || isSending) return;
    const raw = getRawScopedTicket(activeReplyTarget.id);
    if (!raw) return;
    await processTicketTurn({
      targetTicket: raw,
      userText: 'לא יודע / דלג',
      attachment: null,
      isSkipAction: true,
    });
  };

  const handleRequestHuman = async () => {
    if (!activeReplyTarget || isSending) return;
    const raw = getRawScopedTicket(activeReplyTarget.id);
    if (!raw || raw.status !== 'needs_clarification') return;
    await processTicketTurn({
      targetTicket: raw,
      userText: 'מעוניין בהעברה לנציג אנושי.',
      attachment: null,
      isHumanRequest: true,
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  return (
    <div className="mx-auto max-w-[600px] px-0 py-0 sm:px-4 sm:py-4">
      {/* Single Simulated WhatsApp Frame (No Dashboard, No Staff Tabs) */}
      <section
        aria-label="WhatsApp הדמיה עם ניהול נכסים"
        className="flex h-[calc(100dvh-96px)] min-h-[460px] flex-col overflow-hidden bg-[#EFEAE2] min-[520px]:h-[calc(100dvh-64px)] sm:h-[calc(100dvh-88px)] sm:rounded-2xl sm:border sm:border-slate-300 sm:shadow-lg"
      >
        {/* Classic WhatsApp Green Contact Header (no custom buttons, realistic phone contact display) */}
        <header className="bg-[#075E54] text-white px-3.5 py-3 shrink-0 shadow-xs">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/20 text-white font-bold text-sm shadow-xs">
              <Building2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-[15px] font-bold leading-tight text-white truncate">
                ניהול נכסים · הגפן 8
              </h2>
              <p className="text-xs text-emerald-100/90 flex items-center gap-1.5 truncate">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true"></span>
                <span>{CURRENT_TENANT_SCOPE.tenantName} · {CURRENT_TENANT_SCOPE.unitAddress} · מקוון</span>
              </p>
            </div>
          </div>
        </header>

        {/* Inline Scoped "הפניות שלי" Quick Drawer Inside Chat */}
        {ticketsDrawerOpen && (
          <div
            aria-label="רשימת הפניות שלי בחוזה הפעיל"
            className="border-b border-slate-200 bg-white px-3.5 py-2.5 shrink-0 max-h-60 overflow-y-auto ops-scroll space-y-2"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#075E54]">
                הפניות שלי · {CURRENT_TENANT_SCOPE.unitAddress} (חוזה פעיל בלבד)
              </span>
              <button
                type="button"
                onClick={() => setTicketsDrawerOpen(false)}
                aria-label="סגירת רשימת פניות"
                className="rounded p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sortedPublicTickets.length === 0 ? (
              <p className="text-xs text-slate-500 py-2">אין פניות פתוחות או קודמות בחוזה זה.</p>
            ) : (
              <div className="space-y-1.5">
                {sortedPublicTickets.map((t) => {
                  const isTarget = activeReplyTarget?.id === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => handleSelectTicketFromList(t)}
                      className={`w-full text-right rounded-lg border px-3 py-2 transition-colors cursor-pointer ${
                        isTarget
                          ? 'border-[#075E54] bg-emerald-50/70'
                          : 'border-slate-200 bg-[#F8FAFC] hover:bg-slate-100/70'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono-tabular text-xs font-bold text-[#075E54]">
                          #{t.id}
                        </span>
                        <StatusPill ticket={t} audience="tenant" compact />
                      </div>
                      <p className="mt-0.5 text-sm font-semibold text-[#102436] line-clamp-1">
                        {t.title}
                      </p>
                      <div className="mt-0.5 flex items-center justify-between text-[11px] text-slate-500">
                        <span>{t.category}</span>
                        <span>
                          {t.status === 'needs_clarification'
                            ? 'לחץ להמשך מענה לפנייה זו'
                            : formatHebrewDateTime(t.updatedAt)}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Unified Chronological WhatsApp Message Feed */}
        <div className="ops-scroll flex-1 overflow-y-auto px-3 py-3.5 sm:px-4 space-y-2.5">
          {/* Brief WhatsApp encryption/demo banner */}
          <div className="flex justify-center">
            <span className="rounded-lg bg-white/85 px-3 py-1 text-[11px] font-medium text-slate-600 shadow-xs text-center">
              ערוץ הודעות הדמיה · כל עדכוני הפניות והניתובים מופיעים כאן לפי סדר הזמן
            </span>
          </div>

          {unifiedFeed.map((item) => {
            const { message: msg } = item;
            const isTenant = msg.sender === 'tenant';
            const isEmergency = Boolean(msg.isEmergencyNotice);
            const isRoutingUpdate = msg.kind === 'routing_update';
            const isHighlighted = highlightedTicketId === item.ticketId;
            const canClickReplyHere =
              !isTenant &&
              item.ticketStatus === 'needs_clarification' &&
              item.isLastMessageOfTicket &&
              activeReplyTarget?.id !== item.ticketId;

            return (
              <div
                key={item.key}
                ref={(el) => {
                  msgRefs.current[item.key] = el;
                }}
                className={`flex ${isTenant ? 'justify-start' : 'justify-end'}`}
              >
                <div
                  className={`max-w-[88%] sm:max-w-[80%] rounded-xl px-3.5 py-2.5 shadow-xs transition-all ${
                    isHighlighted ? 'ring-2 ring-[#075E54]' : ''
                  } ${
                    isEmergency
                      ? 'border border-red-300 bg-red-50 text-red-950'
                      : isTenant
                        ? 'bg-[#D9FDD3] text-[#102436]'
                        : isRoutingUpdate
                          ? 'border border-emerald-300 bg-white text-[#102436]'
                          : 'bg-white text-[#102436]'
                  }`}
                >
                  {/* Bubble Header with Numbered Thread Reference (#ID) */}
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`font-mono-tabular font-bold rounded px-1.5 py-0.5 ${
                          isEmergency
                            ? 'bg-red-100 text-red-900'
                            : isTenant
                              ? 'bg-[#075E54]/10 text-[#075E54]'
                              : 'bg-slate-100 text-[#173956]'
                        }`}
                      >
                        #{item.ticketId}
                      </span>
                      <span className="font-semibold text-[#173956]">
                        {isEmergency
                          ? 'מוקד חירום (הדמיה)'
                          : isTenant
                            ? CURRENT_TENANT_SCOPE.tenantName
                            : isRoutingUpdate
                              ? 'עדכון ניהול נכסים'
                              : 'ניהול נכסים'}
                      </span>
                    </div>

                    <span className="font-mono-tabular text-slate-500">
                      {formatHebrewTime(msg.timestamp)}
                    </span>
                  </div>

                  {msg.attachment && <MediaAttachmentView attachment={msg.attachment} />}

                  <p className="whitespace-pre-line text-[15px] leading-relaxed">{msg.text}</p>

                  {/* Subtle inline source indicator on assistant/system outcome bubbles */}
                  {!isTenant && item.isLastMessageOfTicket && (
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      {item.ticketUsedFallback ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-800">
                          <AlertOctagon className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>
                            מקור: גיבוי מקומי
                            {item.ticketFallbackReason ? ` · ${item.ticketFallbackReason}` : ''}
                          </span>
                        </span>
                      ) : item.ticketSource === 'emergency_rule' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-800">
                          <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>מקור: מנגנון חירום מיידי</span>
                        </span>
                      ) : item.ticketSource === 'gemini' ? (
                        <span className="inline-flex items-center gap-1 font-medium text-[#075E54]">
                          <Check className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>מקור: Gemini</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">נתוני דוגמה</span>
                      )}

                      {canClickReplyHere && (
                        <button
                          type="button"
                          onClick={() => {
                            setReplyTargetTicketId(item.ticketId);
                            setTimeout(() => composerRef.current?.focus(), 20);
                          }}
                          className="rounded-md bg-[#075E54] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#054A42] cursor-pointer"
                        >
                          השב לפנייה #{item.ticketId}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {/* Ephemeral Privacy Refusals (never persisted as fake tickets) */}
          {privacyNotices.map((pn) => (
            <div key={pn.id} className="space-y-2">
              <div className="flex justify-start">
                <div className="max-w-[88%] sm:max-w-[80%] rounded-xl bg-[#D9FDD3] px-3.5 py-2.5 text-[#102436] shadow-xs">
                  <div className="mb-1 flex items-center justify-between gap-3 text-[11px]">
                    <span className="font-semibold text-[#075E54]">
                      {CURRENT_TENANT_SCOPE.tenantName}
                    </span>
                    <span className="font-mono-tabular text-slate-500">
                      {formatHebrewTime(pn.timestamp)}
                    </span>
                  </div>
                  <p className="text-[15px] leading-relaxed">{pn.userText}</p>
                </div>
              </div>
              <div className="flex justify-end">
                <div className="max-w-[88%] sm:max-w-[80%] rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-amber-950 shadow-xs">
                  <div className="mb-1 flex items-center justify-between gap-3 text-[11px]">
                    <span className="font-semibold text-amber-900">מדיניות פרטיות</span>
                    <span className="font-mono-tabular text-amber-800">
                      {formatHebrewTime(pn.timestamp)}
                    </span>
                  </div>
                  <p className="text-[15px] leading-relaxed">{pn.replyText}</p>
                </div>
              </div>
            </div>
          ))}

          {/* Transient Greeting / Small Talk / Thanks Exchanges (no ticket created) */}
          {transientGreetingExchanges.map((gx) => (
            <div key={gx.id} className="space-y-2">
              <div className="flex justify-start">
                <div className="max-w-[88%] sm:max-w-[80%] rounded-xl bg-[#D9FDD3] px-3.5 py-2.5 text-[#102436] shadow-xs">
                  <div className="mb-1 flex items-center justify-between gap-3 text-[11px]">
                    <span className="font-semibold text-[#075E54]">
                      {CURRENT_TENANT_SCOPE.tenantName}
                    </span>
                    <span className="font-mono-tabular text-slate-500">
                      {formatHebrewTime(gx.timestamp)}
                    </span>
                  </div>
                  <p className="text-[15px] leading-relaxed">{gx.userText}</p>
                </div>
              </div>
              <div className="flex justify-end">
                <div className="max-w-[88%] sm:max-w-[80%] rounded-xl bg-white px-3.5 py-2.5 text-[#102436] shadow-xs border border-emerald-100">
                  <div className="mb-1 flex items-center justify-between gap-3 text-[11px]">
                    <span className="font-semibold text-[#075E54]">ניהול נכסים</span>
                    <span className="font-mono-tabular text-slate-500">
                      {formatHebrewTime(gx.timestamp)}
                    </span>
                  </div>
                  <p className="text-[15px] leading-relaxed">{gx.replyText}</p>

                  {/* Interactive Quick Replies */}
                  <div className="mt-2.5 flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => handleStartNewReport()}
                      className="rounded-full bg-emerald-50 border border-emerald-300 px-2.5 py-1 text-xs font-semibold text-[#075E54] hover:bg-emerald-100 cursor-pointer"
                    >
                      פנייה חדשה
                    </button>
                    <button
                      type="button"
                      onClick={() => setTicketsDrawerOpen(true)}
                      className="rounded-full bg-slate-50 border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                    >
                      הפניות שלי ({sortedPublicTickets.length})
                    </button>
                    {['התריס תקוע', 'הברז מטפטף', 'אין מים חמים בדוד', 'המזגן לא מקרר'].map(
                      (issue) => (
                        <button
                          key={issue}
                          type="button"
                          onClick={() => {
                            setInputText(issue);
                            composerRef.current?.focus();
                          }}
                          className="rounded-full bg-slate-100 hover:bg-emerald-50 border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:text-[#075E54] cursor-pointer"
                        >
                          {issue}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            </div>
          ))}

          {/* Duplicate Open Ticket Confirmation Prompt */}
          {pendingDuplicate && (
            <div className="rounded-xl border border-slate-300 bg-white p-3.5 shadow-sm">
              <p className="text-sm font-bold text-[#173956]">
                נמצאה פנייה פתוחה דומה: #{pendingDuplicate.matchedTicketId} (
                {pendingDuplicate.matchedTitle})
              </p>
              <p className="mt-0.5 text-xs text-slate-600">
                להוסיף את העדכון לפנייה הקיימת או לפתוח פנייה חדשה?
              </p>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmDuplicateAppend()}
                  className="rounded-lg bg-[#075E54] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#054A42] cursor-pointer min-h-[36px]"
                >
                  הוספה לפנייה #{pendingDuplicate.matchedTicketId}
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmDuplicateNew()}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer min-h-[36px]"
                >
                  פתיחת פנייה חדשה
                </button>
              </div>
            </div>
          )}

          {isSending && (
            <div className="flex justify-end">
              <div className="inline-flex items-center gap-2 rounded-xl bg-white px-3.5 py-2 text-sm font-medium text-slate-600 shadow-xs">
                <Loader2 className="h-4 w-4 animate-spin text-[#075E54]" aria-hidden="true" />
                <span>בודק את פרטי הפנייה...</span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Fixed Bottom Composer Area with Explicit Active Reply Target */}
        <div className="border-t border-slate-200 bg-[#F0F2F5] px-3 py-2.5 shrink-0 space-y-2">
          {attachmentError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
            >
              {attachmentError}
            </div>
          )}

          {/* Explicit Active Target Strip so Multiple Threads Never Mix */}
          {activeReplyTarget ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border-r-4 border-r-[#075E54] bg-white px-3 py-1.5 text-xs">
              <div className="min-w-0 flex-1">
                <span className="font-bold text-[#075E54]">
                  משיב לפנייה #{activeReplyTarget.id}
                </span>
                <span className="text-slate-600 truncate"> · {activeReplyTarget.title}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleSkipQuestion()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <SkipForward className="h-3 w-3" aria-hidden="true" />
                  <span>לא יודע / דלג</span>
                </button>
                <button
                  type="button"
                  disabled={isSending}
                  onClick={() => void handleRequestHuman()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#173956] hover:bg-slate-50 cursor-pointer"
                >
                  <UserCheck className="h-3 w-3 text-[#075E54]" aria-hidden="true" />
                  <span>נציג אנושי</span>
                </button>
                <button
                  type="button"
                  onClick={handleStartNewReport}
                  aria-label="מעבר לפתיחת פנייה חדשה"
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-[#075E54] hover:bg-emerald-50 cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  <span>פנייה חדשה</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#075E54]">
                יעד כתיבה: פתיחת פנייה חדשה
              </span>
              <button
                type="button"
                onClick={() => setShowExamples((prev) => !prev)}
                aria-expanded={showExamples}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#173956] hover:bg-slate-50 cursor-pointer"
              >
                <Sparkles className="h-3 w-3 text-[#075E54]" aria-hidden="true" />
                <span>דוגמאות</span>
                <ChevronDown
                  className={`h-3 w-3 transition-transform ${showExamples ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          )}

          {showExamples && !activeReplyTarget && (
            <div className="flex flex-wrap gap-1.5">
              {[
                'התריס החשמלי בסלון תקוע ולא יורד',
                'הברז בכיור המטבח מטפטף מאז הבוקר',
                'המזגן בחדר השינה לא מקרר',
                'הדוד דולק ואין מים חמים',
              ].map((sample) => (
                <button
                  key={sample}
                  type="button"
                  onClick={() => {
                    setInputText(sample);
                    setShowExamples(false);
                    composerRef.current?.focus();
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-[#173956] hover:border-[#075E54] hover:bg-emerald-50 transition-colors cursor-pointer"
                >
                  {sample}
                </button>
              ))}
            </div>
          )}

          {pendingAttachment && (
            <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white p-2">
              {pendingAttachment.kind === 'video' ? (
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-[#075E54] text-white">
                  <Film className="h-5 w-5" aria-hidden="true" />
                </div>
              ) : (
                <img
                  src={pendingAttachment.dataUrl}
                  alt="תצוגה מקדימה"
                  referrerPolicy="no-referrer"
                  className="h-10 w-10 rounded-md object-cover border border-slate-200"
                />
              )}
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-slate-800 truncate">
                  {pendingAttachment.name}
                </p>
                <p className="text-[11px] text-slate-500">
                  {pendingAttachment.kind === 'video' &&
                  typeof pendingAttachment.durationSec === 'number'
                    ? `סרטון (${pendingAttachment.durationSec} שנ׳)`
                    : 'תמונה מצורפת'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingAttachment(null)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                aria-label="הסרת קובץ"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          <div className="flex items-end gap-2">
            {/* Action Menu (תפריט) */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white text-[#075E54] transition-colors hover:bg-slate-50 cursor-pointer shadow-xs"
                title="תפריט פעולות"
                aria-label="תפריט פעולות"
                aria-expanded={menuOpen}
              >
                <Menu className="h-5 w-5" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute bottom-13 right-0 z-30 w-52 rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl space-y-0.5 text-right"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setTicketsDrawerOpen(true);
                      setMenuOpen(false);
                    }}
                    className="w-full text-right flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#173956] hover:bg-slate-100 cursor-pointer"
                  >
                    <ListChecks className="h-4 w-4 text-[#075E54]" />
                    <span>הפניות שלי ({sortedPublicTickets.length})</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleStartNewReport();
                      setMenuOpen(false);
                    }}
                    className="w-full text-right flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#075E54] hover:bg-emerald-50 cursor-pointer"
                  >
                    <MessageSquarePlus className="h-4 w-4" />
                    <span>פנייה חדשה</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowExamples((prev) => !prev);
                      setMenuOpen(false);
                    }}
                    className="w-full text-right flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#173956] hover:bg-slate-100 cursor-pointer"
                  >
                    <Sparkles className="h-4 w-4 text-[#075E54]" />
                    <span>דוגמאות לתקלות</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleRequestHuman();
                      setMenuOpen(false);
                    }}
                    className="w-full text-right flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold text-[#173956] hover:bg-slate-100 cursor-pointer"
                  >
                    <UserCheck className="h-4 w-4 text-[#075E54]" />
                    <span>סיוע נציג אנושי</span>
                  </button>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime"
              onChange={(e) => void handleFileChange(e)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isSending}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-slate-300 bg-white text-[#075E54] transition-colors hover:bg-slate-50 disabled:opacity-50 cursor-pointer shadow-xs"
              title="צירוף תמונה או סרטון עד 10 שניות"
              aria-label="צירוף תמונה או סרטון"
            >
              <ImagePlus className="h-5 w-5" />
            </button>

            <textarea
              ref={composerRef}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              rows={1}
              disabled={isSending}
              aria-label="תיאור תקלה או תשובה"
              placeholder={
                activeReplyTarget
                  ? `כתוב תשובה לפנייה #${activeReplyTarget.id}...`
                  : 'תאר תקלה חדשה בעברית...'
              }
              className="min-h-[44px] max-h-28 flex-1 resize-none rounded-2xl border border-slate-300 bg-white px-4 py-2.5 text-[15px] text-[#102436] placeholder:text-slate-400 focus:border-[#075E54] focus:outline-none"
            />

            <button
              type="button"
              onClick={() => void handleSend()}
              disabled={isSending || (!inputText.trim() && !pendingAttachment)}
              aria-label="שליחה"
              className="inline-flex h-11 w-11 sm:w-auto sm:px-4 items-center justify-center gap-1.5 rounded-full bg-[#075E54] text-sm font-semibold text-white transition-colors hover:bg-[#054A42] disabled:opacity-45 shrink-0 cursor-pointer"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">שליחה</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
