import type { DemoState, Ticket } from '../types/triage.ts';
import { clearMediaIndexedDb } from './mediaDb.ts';
import { createSeedState } from './policy.ts';

const STORAGE_KEY = 'smart_property_mgmt_demo_v2';

function stripAttachmentDataUrls(tickets: Ticket[]): Ticket[] {
  return tickets.map((t) => ({
    ...t,
    messages: t.messages.map((m) =>
      m.attachment
        ? {
            ...m,
            attachment: {
              mediaId: m.attachment.mediaId,
              kind: m.attachment.kind,
              name: m.attachment.name,
              mimeType: m.attachment.mimeType,
              sizeBytes: m.attachment.sizeBytes,
              durationSec: m.attachment.durationSec,
            },
          }
        : m
    ),
  }));
}

export function loadDemoState(): DemoState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const seed = createSeedState();
      saveDemoState(seed);
      return seed;
    }
    const parsed = JSON.parse(raw) as Partial<DemoState>;
    if (!parsed || !Array.isArray(parsed.tickets) || typeof parsed.nextTicketId !== 'number') {
      const seed = createSeedState();
      saveDemoState(seed);
      return seed;
    }
    const seedTicketIds = new Set([1038, 1041, 1042]);
    const normalizedTickets = (parsed.tickets as Ticket[]).map((t) => {
      const withSource =
        seedTicketIds.has(t.id) &&
        !t.triage?.usedFallback &&
        (!t.triage?.source || t.triage.source === 'gemini')
          ? {
              ...t,
              triage: {
                ...t.triage,
                source: 'seed_demo' as const,
              },
            }
          : t;

      const isRouted =
        withSource.status === 'auto_routed' ||
        withSource.status === 'approved_dispatch' ||
        withSource.status === 'emergency_escalated';

      return {
        ...withSource,
        routedAt: withSource.routedAt ?? (isRouted ? withSource.decidedAt ?? withSource.updatedAt : null),
        qualityReview: withSource.qualityReview ?? null,
      };
    });

    const maxTicketId = normalizedTickets.reduce((max, t) => Math.max(max, t.id || 0), 1042);
    return {
      tickets: normalizedTickets,
      propertyHistory: Array.isArray(parsed.propertyHistory)
        ? parsed.propertyHistory
        : createSeedState().propertyHistory,
      nextTicketId: Math.max(1043, parsed.nextTicketId, maxTicketId + 1),
    };
  } catch {
    return createSeedState();
  }
}

export function saveDemoState(state: DemoState): void {
  try {
    const cleanState: DemoState = {
      ...state,
      tickets: stripAttachmentDataUrls(state.tickets),
    };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cleanState));
  } catch {
    // Ignore quota errors
  }
}

export function resetDemoState(): DemoState {
  const seed = createSeedState();
  saveDemoState(seed);
  void clearMediaIndexedDb();
  return seed;
}

export function formatHebrewDateTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('he-IL', {
      day: '2-digit',
      month: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function formatHebrewTime(iso: string): string {
  try {
    return new Intl.DateTimeFormat('he-IL', {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return '';
  }
}
