import { useEffect, useState } from 'react';
import { DanaView } from './components/DanaView.tsx';
import { OriView } from './components/OriView.tsx';
import { TenantView } from './components/TenantView.tsx';
import { TopBar } from './components/TopBar.tsx';
import {
  CURRENT_TENANT_SCOPE,
  computeInternalStaffRiskFlags,
  projectTicketForTenant,
} from './lib/policy.ts';
import { loadDemoState, resetDemoState, saveDemoState } from './lib/storage.ts';
import type {
  DemoMode,
  DemoState,
  StaffRole,
  TenantPublicTicket,
  Ticket,
} from './types/triage.ts';

export default function App() {
  const [demoMode, setDemoMode] = useState<DemoMode>('whatsapp');
  const [staffRole, setStaffRole] = useState<StaffRole>('dana');
  const [demoState, setDemoState] = useState<DemoState>(() => loadDemoState());

  useEffect(() => {
    saveDemoState(demoState);
  }, [demoState]);

  const enrichTicketWithInternalFlags = (ticket: Ticket, state: DemoState): Ticket => {
    const combinedText = ticket.messages
      .filter((m) => m.sender === 'tenant')
      .map((m) => m.text)
      .join('\n');
    const staffRiskFlags = computeInternalStaffRiskFlags(
      ticket.unitId,
      ticket.triage.category,
      combinedText,
      state.propertyHistory,
      ticket.intakeFacts?.location
    );
    return {
      ...ticket,
      triage: {
        ...ticket.triage,
        staffRiskFlags,
      },
    };
  };

  const handleCreateTicket = (newTicket: Ticket) => {
    setDemoState((prev) => {
      const enriched = enrichTicketWithInternalFlags(newTicket, prev);
      return {
        ...prev,
        tickets: [enriched, ...prev.tickets],
        nextTicketId: Math.max(prev.nextTicketId + 1, enriched.id + 1),
      };
    });
  };

  const handleUpdateTicket = (updatedTicket: Ticket) => {
    setDemoState((prev) => {
      const enriched = enrichTicketWithInternalFlags(updatedTicket, prev);
      return {
        ...prev,
        tickets: prev.tickets.map((t) => (t.id === enriched.id ? enriched : t)),
      };
    });
  };

  const handleResetDemo = () => {
    const fresh = resetDemoState();
    setDemoState(fresh);
    setDemoMode('whatsapp');
    setStaffRole('dana');
  };

  // Explicit public projection strictly scoped by current tenantId + leaseId + unitId.
  // propertyHistory, old-lease tickets (#1038), other tenants (#1041), and staff notes NEVER reach TenantView.
  const tenantPublicTickets: TenantPublicTicket[] = demoState.tickets
    .map((t) => projectTicketForTenant(t, CURRENT_TENANT_SCOPE))
    .filter((t): t is TenantPublicTicket => t !== null);

  // Also pass raw scoped tickets ONLY for duplicate detection & appending messages safely via App callbacks
  const getRawScopedTicket = (ticketId: number): Ticket | null => {
    const found = demoState.tickets.find(
      (t) =>
        t.id === ticketId &&
        t.tenantId === CURRENT_TENANT_SCOPE.tenantId &&
        t.leaseId === CURRENT_TENANT_SCOPE.leaseId &&
        t.unitId === CURRENT_TENANT_SCOPE.unitId
    );
    return found ?? null;
  };

  const danaPendingCount = demoState.tickets.filter((t) => t.status === 'pending_dana').length;
  const oriPendingCount = demoState.tickets.filter((t) => t.status === 'pending_ori').length;

  return (
    <div className="min-h-screen flex flex-col bg-[#F1F5F9] text-[#102436]">
      <TopBar
        demoMode={demoMode}
        staffRole={staffRole}
        onSelectMode={setDemoMode}
        onSelectStaffRole={setStaffRole}
        danaPendingCount={danaPendingCount}
        oriPendingCount={oriPendingCount}
        onResetDemo={handleResetDemo}
      />

      <main className="flex-1">
        {demoMode === 'whatsapp' && (
          <TenantView
            publicTickets={tenantPublicTickets}
            getRawScopedTicket={getRawScopedTicket}
            nextTicketId={demoState.nextTicketId}
            onCreateTicket={handleCreateTicket}
            onUpdateTicket={handleUpdateTicket}
          />
        )}

        {demoMode === 'staff' && staffRole === 'dana' && (
          <DanaView
            tickets={demoState.tickets}
            propertyHistory={demoState.propertyHistory}
            onUpdateTicket={handleUpdateTicket}
          />
        )}

        {demoMode === 'staff' && staffRole === 'ori' && (
          <OriView
            tickets={demoState.tickets}
            propertyHistory={demoState.propertyHistory}
            onUpdateTicket={handleUpdateTicket}
          />
        )}
      </main>
    </div>
  );
}
