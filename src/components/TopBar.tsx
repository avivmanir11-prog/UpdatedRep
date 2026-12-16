import {
  Building2,
  MessageCircle,
  MoreHorizontal,
  RotateCcw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { DemoMode, StaffRole } from '../types/triage.ts';

interface TopBarProps {
  demoMode: DemoMode;
  staffRole: StaffRole;
  onSelectMode: (mode: DemoMode) => void;
  onSelectStaffRole: (role: StaffRole) => void;
  danaPendingCount: number;
  oriPendingCount: number;
  onResetDemo: () => void;
}

export function TopBar({
  demoMode,
  staffRole,
  onSelectMode,
  onSelectStaffRole,
  danaPendingCount,
  oriPendingCount,
  onResetDemo,
}: TopBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [menuOpen]);

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white text-[#102436]">
        {/* External Demo-Only Switcher Bar (outside simulated phone & outside staff role tabs) */}
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-6">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[#173956] text-white">
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
            </div>
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="text-sm font-bold tracking-tight text-[#173956] truncate">
                Smart Property Management
              </h1>
              <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                הדמיה · נתונים לדוגמה
              </span>
              <span className="shrink-0 whitespace-nowrap rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-800" dir="ltr">
                M2 · v1.1
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* External Demo Mode Switch */}
            <nav
              aria-label="מצב הדמיה חיצוני"
              className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100 p-0.5"
            >
              <button
                type="button"
                onClick={() => onSelectMode('whatsapp')}
                aria-pressed={demoMode === 'whatsapp'}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[34px] ${
                  demoMode === 'whatsapp'
                    ? 'bg-[#075E54] text-white shadow-xs'
                    : 'text-slate-700 hover:text-[#173956]'
                }`}
              >
                <MessageCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>WhatsApp הדמיה</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectMode('staff')}
                aria-pressed={demoMode === 'staff'}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[34px] ${
                  demoMode === 'staff'
                    ? 'bg-[#173956] text-white shadow-xs'
                    : 'text-slate-700 hover:text-[#173956]'
                }`}
              >
                <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>מערכת הצוות</span>
              </button>
            </nav>

            {/* Overflow Menu (Simulation Note + Reset) */}
            <div ref={menuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => setMenuOpen((prev) => !prev)}
                aria-label="אפשרויות והדמיה"
                aria-expanded={menuOpen}
                aria-haspopup="menu"
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition-colors hover:bg-slate-50 hover:text-[#173956] cursor-pointer"
              >
                <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>

              {menuOpen && (
                <div
                  role="menu"
                  className="absolute left-0 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-3.5 shadow-lg z-40 text-right"
                >
                  <p className="text-xs font-semibold text-[#173956]">
                    הדמיה · נתונים לדוגמה
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-600">
                    מעבר חיצוני בין ממשק הוואטסאפ של הדייר למערכת הפנימית של הצוות — ללא התחברות או פעולות חיצוניות.
                  </p>
                  <div className="mt-3 border-t border-slate-100 pt-2.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        setConfirmResetOpen(true);
                      }}
                      className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-[#173956] transition-colors hover:bg-slate-100 cursor-pointer min-h-[38px]"
                    >
                      <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>איפוס הדמיה</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Staff System Sub-Navigation (ONLY visible inside מערכת הצוות; Yoav is NOT a staff tab) */}
        {demoMode === 'staff' && (
          <div className="border-t border-slate-200 bg-[#F8FAFC]">
            <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2 px-3 py-1.5 sm:px-6">
              <nav aria-label="עמדות הצוות" className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSelectStaffRole('dana')}
                  aria-current={staffRole === 'dana' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[38px] border ${
                    staffRole === 'dana'
                      ? 'border-[#0F766E] bg-[#0D9488] text-white'
                      : 'border-teal-200 bg-white text-[#0F766E] hover:bg-[#F0FAF8]'
                  }`}
                >
                  <span>דנה · ניהול פניות</span>
                  {danaPendingCount > 0 && (
                    <span
                      className={`inline-flex h-5 min-w-5 items-center justify-center rounded px-1.5 text-xs font-bold tabular-nums ${
                        staffRole === 'dana'
                          ? 'bg-white/20 text-white'
                          : 'bg-teal-100 text-[#0F766E]'
                      }`}
                    >
                      {danaPendingCount}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => onSelectStaffRole('ori')}
                  aria-current={staffRole === 'ori' ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer min-h-[38px] border ${
                    staffRole === 'ori'
                      ? 'border-indigo-700 bg-indigo-600 text-white'
                      : 'border-indigo-200 bg-white text-indigo-800 hover:bg-indigo-50'
                  }`}
                >
                  <span>אורי · ניהול חריגים</span>
                  {oriPendingCount > 0 && (
                    <span
                      className={`inline-flex h-5 min-w-5 items-center justify-center rounded px-1.5 text-xs font-bold tabular-nums ${
                        staffRole === 'ori'
                          ? 'bg-white/20 text-white'
                          : 'bg-indigo-100 text-indigo-800'
                      }`}
                    >
                      {oriPendingCount}
                    </span>
                  )}
                </button>
              </nav>

              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
                <ShieldCheck className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>מערכת תפעול פנימית · מופרדת מממשק הדייר</span>
              </span>
            </div>
          </div>
        )}
      </header>

      {/* Inline Confirmation Modal (no window.confirm) */}
      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-dialog-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <h2 id="reset-dialog-title" className="text-base font-bold text-[#173956]">
              איפוס נתוני ההדמיה?
            </h2>
            <p className="mt-2 text-[15px] leading-relaxed text-slate-600">
              פעולה זו תמחק פניות חדשות שנוצרו בהדמיה ותשחזר את מצב הפתיחה המקורי עם פנייה #1042 אצל דנה ופנייה #1041 אצל אורי.
            </p>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[40px]"
              >
                ביטול
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetDemo();
                  setConfirmResetOpen(false);
                }}
                className="rounded-lg bg-[#173956] px-4 py-2 text-sm font-medium text-white hover:bg-[#0F273D] cursor-pointer min-h-[40px]"
              >
                אישור ואיפוס
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
