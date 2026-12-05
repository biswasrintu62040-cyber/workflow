import { useEffect, useState } from 'react';
import {
  BookmarkCheck,
  Briefcase,
  ChevronDown,
  LayoutDashboard,
  LogOut,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  ActiveWorkspaceSection,
  WorkSectionTarget,
} from '../types/client';

const WORK_SUBSECTIONS: WorkSectionTarget[] = [
  'Website Development',
  'Management Development',
  'Meta Ad Development',
];

interface SidebarProps {
  user: User;
  isAdmin: boolean;
  activeSection: ActiveWorkspaceSection;
  onSelectSection: (section: ActiveWorkspaceSection) => void;
  totalClients: number;
  overdueCount: number;
  keywordIndex: Array<{ keyword: string; count: number }>;
  activeKeyword: string | null;
  hasUnsavedDraft: boolean;
  onSelectKeyword: (kw: string | null) => void;
  onDetailsIconSave: () => void;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  user,
  isAdmin,
  activeSection,
  onSelectSection,
  totalClients,
  overdueCount,
  hasUnsavedDraft,
  onSelectKeyword,
  onDetailsIconSave,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const isWorkActive = WORK_SUBSECTIONS.includes(
    activeSection as WorkSectionTarget
  );
  const [workOpen, setWorkOpen] = useState(isWorkActive);

  useEffect(() => {
    if (isWorkActive) {
      setWorkOpen(true);
    }
  }, [isWorkActive]);

  const isAdminPanelActive = isAdmin && activeSection === 'admin-panel';
  const isDashboardActive = activeSection === 'dashboard';
  const isDetailsActive = activeSection === 'details';
  const isSmartestAgentActive = activeSection === 'smartest-agent';

  const sidebarContent = (
    <div className="h-full flex flex-col justify-between bg-slate-50/70 border-r border-slate-200 w-64 select-none">
      <div className="p-5 space-y-6 overflow-y-auto">
        <div className="flex items-center justify-between">
          <span className="text-base font-bold tracking-tight text-slate-900 font-display whitespace-nowrap">
            WorkFlow Studio
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1.5 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
            aria-label="Close sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="px-2 text-[11px] font-medium text-slate-400">
            Menu
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                onSelectSection('admin-panel');
                onCloseMobile();
              }}
              className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left text-sm font-semibold transition-colors cursor-pointer ${
                isAdminPanelActive
                  ? 'bg-slate-900 border-slate-900 text-white shadow-2xs'
                  : 'bg-slate-100/80 border-slate-200 text-slate-900 hover:bg-white hover:border-slate-300'
              }`}
            >
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  isAdminPanelActive ? 'text-emerald-400' : 'text-emerald-600'
                }`}
              />
              <span>Admin Panel</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onSelectSection('dashboard');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left text-sm font-semibold transition-colors cursor-pointer ${
              isDashboardActive
                ? 'bg-white border-slate-200 text-slate-900 shadow-2xs'
                : 'bg-transparent border-transparent text-slate-700 hover:bg-white hover:border-slate-200 hover:text-slate-900'
            }`}
          >
            <LayoutDashboard
              className={`w-4 h-4 shrink-0 ${
                isDashboardActive ? 'text-blue-600' : 'text-slate-500'
              }`}
            />
            <span>Dashboard</span>
          </button>

          <div
            className={`group flex items-center justify-between rounded-xl border transition-colors ${
              hasUnsavedDraft
                ? 'bg-blue-50/80 border-blue-200'
                : isDetailsActive
                  ? 'bg-white border-slate-200 shadow-2xs'
                  : 'bg-transparent border-transparent hover:bg-white hover:border-slate-200'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                onSelectSection('details');
                onSelectKeyword(null);
                onCloseMobile();
              }}
              className="flex-1 flex items-center gap-2 px-3 py-2.5 text-left text-sm font-semibold text-slate-900 cursor-pointer"
            >
              {overdueCount > 0 && (
                <span
                  aria-label={`${overdueCount} due`}
                  className="w-2 h-2 rounded-full bg-red-600 shrink-0"
                />
              )}
              <span>Details</span>
              <span className="text-xs font-mono font-normal text-slate-400 tabular-nums">
                {totalClients}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectSection('details');
                onDetailsIconSave();
                onCloseMobile();
              }}
              title={
                hasUnsavedDraft
                  ? 'Save current details now'
                  : 'Save & keep Details workspace synced'
              }
              aria-label="Save Details"
              className={`mr-1.5 p-2 rounded-lg transition-colors cursor-pointer shrink-0 ${
                hasUnsavedDraft
                  ? 'bg-blue-600 text-white hover:bg-blue-700'
                  : 'text-blue-600 hover:bg-blue-50'
              }`}
            >
              <BookmarkCheck className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-1 pt-0.5">
            <button
              type="button"
              onClick={() => setWorkOpen((prev) => !prev)}
              aria-expanded={workOpen}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-left text-sm font-semibold transition-colors cursor-pointer ${
                workOpen || isWorkActive
                  ? 'bg-white border-slate-200 text-slate-900 shadow-2xs'
                  : 'bg-transparent border-transparent text-slate-700 hover:bg-white hover:border-slate-200 hover:text-slate-900'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Briefcase className="w-4 h-4 text-slate-500 shrink-0" />
                <span>Work</span>
              </span>
              <ChevronDown
                className={`w-4 h-4 text-slate-400 transition-transform duration-150 ${
                  workOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {workOpen && (
              <div className="pl-3 space-y-1 pt-0.5">
                {WORK_SUBSECTIONS.map((item) => {
                  const isActive = activeSection === item;
                  return (
                    <button
                      key={item}
                      type="button"
                      onClick={() => {
                        onSelectSection(item);
                        onCloseMobile();
                      }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-blue-50 text-blue-700 font-semibold'
                          : 'text-slate-600 hover:bg-white hover:text-slate-900'
                      }`}
                    >
                      {item}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              onSelectSection('smartest-agent');
              onCloseMobile();
            }}
            className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-left text-sm font-semibold transition-colors cursor-pointer ${
              isSmartestAgentActive
                ? 'bg-white border-slate-200 text-slate-900 shadow-2xs'
                : 'bg-transparent border-transparent text-slate-700 hover:bg-white hover:border-slate-200 hover:text-slate-900'
            }`}
          >
            <Sparkles
              className={`w-4 h-4 shrink-0 ${
                isSmartestAgentActive ? 'text-blue-600' : 'text-slate-500'
              }`}
            />
            <span>Smartest Agent</span>
          </button>
        </div>
      </div>

      <div className="p-4 border-t border-slate-200 bg-white/80">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="min-w-0">
            <p className="text-xs font-medium text-slate-900 truncate">
              {user.displayName || 'Workspace Member'}
            </p>
            <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-slate-900/20 backdrop-blur-[1px]"
            onClick={onCloseMobile}
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
