import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  HelpCircle,
  ShieldAlert,
  UserCheck,
  Wrench,
} from 'lucide-react';
import {
  getStaffStatusLabel,
  getTenantPublicStatus,
  getUrgencyLabel,
} from '../lib/policy.ts';
import type { TenantPublicTicket, Ticket, UrgencyLevel } from '../types/triage.ts';

interface StatusPillProps {
  ticket: Ticket | TenantPublicTicket;
  audience: 'tenant' | 'staff';
  compact?: boolean;
}

export function StatusPill({ ticket, audience, compact = false }: StatusPillProps) {
  const label =
    audience === 'tenant'
      ? 'publicStatusLabel' in ticket
        ? ticket.publicStatusLabel
        : getTenantPublicStatus(ticket).label
      : getStaffStatusLabel(ticket.status);

  let colorClasses = 'bg-slate-100 text-slate-800';
  let Icon = Clock;

  switch (ticket.status) {
    case 'emergency_escalated':
      colorClasses = 'bg-red-50 text-red-800 border border-red-200';
      Icon = ShieldAlert;
      break;
    case 'needs_clarification':
      colorClasses = 'bg-amber-50 text-amber-900 border border-amber-200';
      Icon = HelpCircle;
      break;
    case 'pending_dana':
      colorClasses = 'bg-slate-100 text-[#173956] border border-slate-200';
      Icon = Clock;
      break;
    case 'pending_ori':
      colorClasses = 'bg-indigo-50 text-indigo-900 border border-indigo-200';
      Icon = UserCheck;
      break;
    case 'auto_routed':
      colorClasses = 'bg-[#F0FAF8] text-[#0F766E] border border-teal-200';
      Icon = Wrench;
      break;
    case 'approved_dispatch':
      colorClasses = 'bg-emerald-50 text-emerald-800 border border-emerald-200';
      Icon = CheckCircle2;
      break;
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md font-medium whitespace-nowrap shrink-0 ${
        compact ? 'px-2 py-0.5 text-xs' : 'px-2.5 py-0.5 text-xs'
      } ${colorClasses}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function UrgencyPill({ urgency }: { urgency: UrgencyLevel }) {
  const label = getUrgencyLabel(urgency);

  let classes = 'text-slate-600';
  let Icon = Clock;

  switch (urgency) {
    case 'critical':
      classes = 'text-red-700 font-semibold';
      Icon = ShieldAlert;
      break;
    case 'high':
      classes = 'text-orange-700 font-semibold';
      Icon = AlertTriangle;
      break;
    case 'medium':
      classes = 'text-amber-800 font-medium';
      Icon = Clock;
      break;
    case 'low':
      classes = 'text-slate-600 font-medium';
      Icon = CheckCircle2;
      break;
  }

  return (
    <span
      className={`inline-flex items-center gap-1 text-xs whitespace-nowrap shrink-0 ${classes}`}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
