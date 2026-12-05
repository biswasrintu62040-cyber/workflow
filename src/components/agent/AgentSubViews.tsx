import { useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderKanban,
  Globe,
  Lock,
  MessageSquarePlus,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Shield,
  Sliders,
  Table2,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import {
  AGENT_LIMITS,
  DEFAULT_AGENT_PROFILE,
  LANGUAGE_OPTIONS,
  RESPONSE_STYLE_OPTIONS,
  TONE_OPTIONS,
  VOICE_OPTIONS,
  type AgentConversation,
  type AgentEngineStatus,
  type AgentLanguageCode,
  type AgentProfile,
  type AgentProject,
  type AgentResponseStyle,
  type AgentTone,
  type AgentVoiceName,
  type GoogleSheetsSyncResult,
  type PublicChatRecord,
} from '../../types/agent';
import { formatSlashDate } from '../../utils/istTime';
import { MarkdownContent } from './MarkdownContent';

// ==========================================
// 1. Customize — Personal AI Instructions
// ==========================================

const INSTRUCTION_PRESETS = [
  {
    label: 'Hinglish Business Brief',
    prompt:
      'Always reply in Hinglish. Keep answers short, professional, and easy to understand. Highlight pending payments and action items clearly.',
  },
  {
    label: 'Executive Summary',
    prompt:
      'Lead with key numbers in INR first, followed by 3 concise bullet points and one clear recommended next action.',
  },
  {
    label: 'Hindi Friendly Assistant',
    prompt:
      'Natural aur polite Hindi mein jawab do. Client details aur profit totals clearly point-by-point samjhao.',
  },
];

export function CustomizePanel({
  profile,
  onSave,
  onReset,
}: {
  profile: AgentProfile;
  onSave: (next: AgentProfile) => Promise<void>;
  onReset: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<AgentProfile>(profile);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  const handleSave = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSave(draft);
      setStatusMsg('Personal instructions saved and applied to Chat & Voice.');
    } catch (err) {
      setStatusMsg(
        err instanceof Error ? err.message : 'Failed to save instructions.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleReset = async () => {
    setSaving(true);
    setStatusMsg(null);
    try {
      await onReset();
      setDraft({
        ...DEFAULT_AGENT_PROFILE,
        googleSheetId: profile.googleSheetId ?? null,
      });
      setStatusMsg('Instructions reset to default.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Failed to reset.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-white">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">
            Customize Smartest Agent
          </h2>
          <p className="text-xs text-slate-500">
            Personalize how Smartest Agent responds across your private Chat and Voice sessions. Saved exclusively to your account.
          </p>
        </div>

        <div className="border border-slate-200 rounded-2xl p-5 space-y-5 bg-white">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="agent-custom-prompt"
                className="text-xs font-semibold text-slate-800"
              >
                Custom Instructions
              </label>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                {draft.customPrompt.length}/{AGENT_LIMITS.CUSTOM_PROMPT_MAX}
              </span>
            </div>
            <textarea
              id="agent-custom-prompt"
              rows={5}
              maxLength={AGENT_LIMITS.CUSTOM_PROMPT_MAX}
              value={draft.customPrompt}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, customPrompt: e.target.value }))
              }
              placeholder='Example: "Always reply in Hinglish. Keep answers short, professional, and easy to understand."'
              className="w-full px-3.5 py-2.5 text-sm border border-slate-200 rounded-xl bg-slate-50/40 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/25 resize-y"
            />

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-[11px] text-slate-400">Quick presets:</span>
              {INSTRUCTION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() =>
                    setDraft((prev) => ({ ...prev, customPrompt: preset.prompt }))
                  }
                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-medium text-slate-700 transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-800">
                Preferred Language
              </span>
              <select
                value={draft.preferredLanguage}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    preferredLanguage: e.target.value as AgentLanguageCode,
                  }))
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-800">
                Tone
              </span>
              <select
                value={draft.tone}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    tone: e.target.value as AgentTone,
                  }))
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              >
                {TONE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-semibold text-slate-800">
              Response Style
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {RESPONSE_STYLE_OPTIONS.map((opt) => {
                const selected = draft.responseStyle === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        responseStyle: opt.value as AgentResponseStyle,
                      }))
                    }
                    className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      selected
                        ? 'border-blue-500 bg-blue-50/40'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      {opt.label}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {opt.desc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <button
              type="button"
              onClick={() => void handleReset()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset to Default</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save Instructions'}</span>
            </button>
          </div>

          {statusMsg && (
            <div className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5">
              {statusMsg}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 2. Explore — Smartest Agent Capabilities
// ==========================================

export function ExplorePanel({
  onRunPrompt,
  onStartVoice,
}: {
  onRunPrompt: (prompt: string) => void;
  onStartVoice: () => void;
}) {
  const capabilities = [
    {
      title: 'Dashboard Profit & Deal Audit',
      desc: 'Analyze exact Paid Business Profit, Pending Payments, and Close Rates across Meta Ad, Website, and Management.',
      icon: BarChart3,
      prompt:
        'Give me a complete Dashboard breakdown: Paid Business Profit, Pending Payment total, Deals Finalized, and Deals Not Final across all 3 services.',
    },
    {
      title: 'Pending Payment Follow-Up List',
      desc: 'Identify every client whose deal is final but payment is still pending so you can follow up quickly.',
      icon: Clock,
      prompt:
        'List all clients with Deal Final · Payment Pending along with their service, phone number, and pending amount.',
    },
    {
      title: 'Company Record Smart Search',
      desc: 'Query the centralized Company Search Index across Details, Website, Management, and Meta Ad records.',
      icon: Search,
      prompt:
        'Show all currently active Deals Not Final (in progress) across Website Development, Management Development, and Meta Ad Development.',
    },
    {
      title: "Today's IST Activity & Overdue Brief",
      desc: 'Review overdue scheduled follow-ups, upcoming calls today, and deals updated or collected today in IST.',
      icon: Sliders,
      prompt:
        "Summarize today's company activity in IST including overdue scheduled clients, upcoming calls today, and profit collected today.",
    },
  ];

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-white">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">
            Explore Smartest Agent
          </h2>
          <p className="text-xs text-slate-500">
            Connected directly to your live WorkFlow Studio Dashboard, Work modules, and Company Search Index. Click any tool to run it now.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {capabilities.map((cap) => {
            const Icon = cap.icon;
            return (
              <button
                key={cap.title}
                type="button"
                onClick={() => onRunPrompt(cap.prompt)}
                className="text-left p-5 rounded-2xl border border-slate-200 bg-white hover:border-blue-300 hover:bg-blue-50/15 transition-colors cursor-pointer group flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-700 group-hover:bg-blue-50 group-hover:text-blue-700 flex items-center justify-center transition-colors">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {cap.title}
                  </h3>
                  <p className="text-xs text-slate-500 leading-relaxed">
                    {cap.desc}
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 group-hover:text-blue-700">
                  <span>Run in Chat</span>
                  <ArrowRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5" />
                </div>
              </button>
            );
          })}
        </div>

        <div className="p-5 rounded-2xl border border-slate-200 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Mic className="w-4 h-4 text-blue-600" />
              <span>Real-Time Multilingual Voice Mode</span>
            </div>
            <p className="text-xs text-slate-600">
              Talk hands-free in Hindi, English, or Hinglish with live company lookups, interruption support, and transcript saving.
            </p>
          </div>
          <button
            type="button"
            onClick={onStartVoice}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Open Voice Mode
          </button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 3. Projects — Private Conversation Folders
// ==========================================

export function ProjectsPanel({
  projects,
  conversations,
  onCreateProject,
  onUpdateProject,
  onDeleteProject,
  onOpenConversation,
  onNewChatInProject,
}: {
  projects: AgentProject[];
  conversations: AgentConversation[];
  onCreateProject: (values: {
    name: string;
    description: string;
    instructions: string;
  }) => Promise<void>;
  onUpdateProject: (
    projectId: string,
    values: { name: string; description: string; instructions: string }
  ) => Promise<void>;
  onDeleteProject: (project: AgentProject) => Promise<void>;
  onOpenConversation: (conversationId: string) => void;
  onNewChatInProject: (projectId: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setDescription('');
    setInstructions('');
    setError(null);
    setShowForm(true);
  };

  const openEdit = (p: AgentProject) => {
    setEditingId(p.id);
    setName(p.name);
    setDescription(p.description);
    setInstructions(p.instructions);
    setError(null);
    setShowForm(true);
  };

  const handleSubmit = async () => {
    if (!name.trim()) {
      setError('Please enter a project name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (editingId) {
        await onUpdateProject(editingId, { name, description, instructions });
      } else {
        await onCreateProject({ name, description, instructions });
      }
      setShowForm(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save project.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-white">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-slate-900">Projects</h2>
            <p className="text-xs text-slate-500">
              Group related private conversations with shared project context. Only visible to your account.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Project</span>
          </button>
        </div>

        {showForm && (
          <div className="border border-slate-200 rounded-2xl p-5 bg-slate-50/40 space-y-3.5">
            <div className="text-sm font-bold text-slate-900">
              {editingId ? 'Edit Project' : 'Create Private Project'}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">Name</span>
                <input
                  type="text"
                  maxLength={AGENT_LIMITS.PROJECT_NAME_MAX}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Q2 Meta Ad Clients"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-slate-700">
                  Short Description
                </span>
                <input
                  type="text"
                  maxLength={AGENT_LIMITS.PROJECT_DESC_MAX}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional summary"
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/25"
                />
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-700">
                Project-Specific Instructions (optional)
              </span>
              <textarea
                rows={3}
                maxLength={AGENT_LIMITS.PROJECT_INSTRUCTIONS_MAX}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder="Context automatically applied to chats inside this project..."
                className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              />
            </label>
            {error && <p className="text-xs text-red-600">{error}</p>}
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSubmit()}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {busy ? 'Saving...' : editingId ? 'Update Project' : 'Create'}
              </button>
            </div>
          </div>
        )}

        {projects.length === 0 ? (
          <div className="border border-slate-200 rounded-2xl p-10 text-center space-y-3">
            <FolderKanban className="w-7 h-7 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              No projects yet
            </div>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              Create private project folders to organize client discussions, ad reviews, or weekly payment audits.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {projects.map((project) => {
              const projectChats = conversations.filter(
                (c) => c.projectId === project.id
              );
              return (
                <div
                  key={project.id}
                  className="border border-slate-200 rounded-2xl p-5 bg-white flex flex-col justify-between gap-4"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 truncate">
                          {project.name}
                        </h3>
                        {project.description && (
                          <p className="text-xs text-slate-500 mt-0.5">
                            {project.description}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEdit(project)}
                          aria-label={`Edit ${project.name}`}
                          className="p-1.5 text-slate-400 hover:text-slate-800 hover:bg-slate-100 rounded-lg cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteProject(project)}
                          aria-label={`Delete ${project.name}`}
                          className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {projectChats.length > 0 ? (
                      <div className="pt-2 border-t border-slate-100 space-y-1">
                        {projectChats.slice(0, 4).map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => onOpenConversation(c.id)}
                            className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-slate-50 hover:text-blue-700 truncate transition-colors cursor-pointer"
                          >
                            {c.title}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-400">
                        No conversations assigned yet.
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {projectChats.length}{' '}
                      {projectChats.length === 1 ? 'chat' : 'chats'}
                    </span>
                    <button
                      type="button"
                      onClick={() => onNewChatInProject(project.id)}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                      <span>New Chat Here</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

// ==========================================
// 4. Public Chats — Shared Company Threads
// ==========================================

export function PublicChatsPanel({
  currentUserId,
  publicChats,
  onRevokePublicChat,
  onBackToChat,
}: {
  currentUserId: string;
  publicChats: PublicChatRecord[];
  onRevokePublicChat: (chat: PublicChatRecord) => Promise<void>;
  onBackToChat: () => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    publicChats[0]?.id ?? null
  );
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedId && publicChats.some((c) => c.id === selectedId)) return;
    setSelectedId(publicChats[0]?.id ?? null);
  }, [publicChats, selectedId]);

  const activeChat = publicChats.find((c) => c.id === selectedId) ?? null;

  const handleRevoke = async (chat: PublicChatRecord) => {
    setRevokingId(chat.id);
    try {
      await onRevokePublicChat(chat);
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-white">
      <div className="px-4 sm:px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-slate-900">Public Chats</h2>
          <p className="text-xs text-slate-500">
            Conversations explicitly published by authenticated workspace members. Private chats never appear here.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackToChat}
          className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
        >
          Back to My Chats
        </button>
      </div>

      {publicChats.length === 0 ? (
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-sm text-center space-y-2">
            <Globe className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="text-sm font-semibold text-slate-800">
              No public chats shared yet
            </div>
            <p className="text-xs text-slate-500">
              Use the Share icon beside any conversation in your Chat History to share a single thread with authenticated company members.
            </p>
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-12">
          <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-200 overflow-y-auto divide-y divide-slate-100 max-h-60 md:max-h-none">
            {publicChats.map((chat) => {
              const selected = chat.id === activeChat?.id;
              const isMine = chat.ownerId === currentUserId;
              return (
                <button
                  key={chat.id}
                  type="button"
                  onClick={() => setSelectedId(chat.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                    selected ? 'bg-blue-50/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="text-xs font-semibold text-slate-900 truncate">
                    {chat.title}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1.5 font-mono tabular-nums">
                    <span className="font-sans truncate">
                      {isMine ? 'Shared by you' : chat.ownerLabel}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{chat.messageCount} msgs</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatSlashDate(chat.updatedAtMs)}</span>
                  </div>
                </button>
              );
            })}
          </div>

          <div className="md:col-span-8 flex flex-col min-h-0 overflow-y-auto p-5 sm:p-6">
            {activeChat ? (
              <div className="max-w-3xl mx-auto w-full space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-100">
                  <div className="space-y-1 min-w-0">
                    <h3 className="text-base font-bold text-slate-900">
                      {activeChat.title}
                    </h3>
                    <div className="text-xs text-slate-500">
                      Shared by {activeChat.ownerId === currentUserId ? 'You' : activeChat.ownerLabel} ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatSlashDate(activeChat.updatedAtMs)}
                      </span>
                    </div>
                  </div>
                  {activeChat.ownerId === currentUserId && (
                    <button
                      type="button"
                      disabled={revokingId === activeChat.id}
                      onClick={() => void handleRevoke(activeChat)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-red-200 bg-red-50/60 hover:bg-red-100 text-red-700 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>
                        {revokingId === activeChat.id
                          ? 'Revoking...'
                          : 'Make Private'}
                      </span>
                    </button>
                  )}
                </div>

                <div className="space-y-4">
                  {activeChat.messages.map((m, idx) => (
                    <div
                      key={idx}
                      className={`flex ${
                        m.role === 'user' ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      <div
                        className={
                          m.role === 'user'
                            ? 'max-w-[82%] px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-sm leading-relaxed'
                            : 'max-w-full w-full py-1'
                        }
                      >
                        {m.role === 'user' ? (
                          <p className="whitespace-pre-wrap">{m.content}</p>
                        ) : (
                          <MarkdownContent content={m.content} />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

// ==========================================
// 5. Settings — Language, Voice, Privacy, Index
// ==========================================

const SHEET_TABS_PREVIEW = [
  'Users',
  'Conversations',
  'Messages',
  'Memory',
  'Conversation Index',
  'Memory Index',
  'Projects',
  'Project Index',
];

function GoogleGIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 000 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export function SettingsPanel({
  profile,
  engineStatus,
  indexedCount,
  conversationsCount,
  projectsCount,
  hasSheetsToken,
  onSaveProfile,
  onOpenCustomize,
  onSyncIndexNow,
  onAuthorizeGoogleSheets,
  onConfirmSyncGoogleSheets,
  onDisconnectGoogleSheet,
  onClearAllHistory,
}: {
  profile: AgentProfile;
  engineStatus: AgentEngineStatus | null;
  indexedCount: number;
  conversationsCount: number;
  projectsCount: number;
  hasSheetsToken: boolean;
  onSaveProfile: (next: AgentProfile) => Promise<void>;
  onOpenCustomize: () => void;
  onSyncIndexNow: () => Promise<void>;
  onAuthorizeGoogleSheets: () => Promise<boolean>;
  onConfirmSyncGoogleSheets: () => Promise<GoogleSheetsSyncResult>;
  onDisconnectGoogleSheet: () => Promise<void>;
  onClearAllHistory: () => Promise<void>;
}) {
  const [syncing, setSyncing] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [sheetsAuthBusy, setSheetsAuthBusy] = useState(false);
  const [sheetsSyncBusy, setSheetsSyncBusy] = useState(false);
  const [sheetsDisconnectBusy, setSheetsDisconnectBusy] = useState(false);
  const [showSheetsConfirmModal, setShowSheetsConfirmModal] = useState(false);
  const [sheetsModalError, setSheetsModalError] = useState<string | null>(null);
  const [lastSyncSummary, setLastSyncSummary] = useState<string | null>(null);

  const connectedSheetId = profile.googleSheetId || null;
  const sheetUrl = connectedSheetId
    ? `https://docs.google.com/spreadsheets/d/${connectedSheetId}/edit`
    : null;

  const handleFieldChange = async (partial: Partial<AgentProfile>) => {
    setFeedback(null);
    try {
      await onSaveProfile({ ...profile, ...partial });
      setFeedback('Preference saved to your account.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to save preference.'
      );
    }
  };

  const handleSync = async () => {
    setSyncing(true);
    setFeedback(null);
    try {
      await onSyncIndexNow();
      setFeedback('Company Search Index synchronized with latest records.');
    } catch {
      setFeedback('Index sync failed. Please try again.');
    } finally {
      setSyncing(false);
    }
  };

  const handleAuthorizeSheetsClick = async () => {
    setSheetsAuthBusy(true);
    setFeedback(null);
    setSheetsModalError(null);
    try {
      const granted = await onAuthorizeGoogleSheets();
      if (granted) {
        setShowSheetsConfirmModal(true);
      } else {
        setFeedback(
          'Google sign-in completed, but Google Sheets permission was not granted. Please allow Google Sheets access when prompted.'
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Google Sheets authorization failed.';
      if (!msg.toLowerCase().includes('popup-closed')) {
        setFeedback(msg);
      }
    } finally {
      setSheetsAuthBusy(false);
    }
  };

  const handleConfirmSheetsSync = async () => {
    setSheetsSyncBusy(true);
    setSheetsModalError(null);
    try {
      const res = await onConfirmSyncGoogleSheets();
      setShowSheetsConfirmModal(false);
      const summary = `${
        res.created ? 'Created' : 'Synced'
      } 8-tab Google Sheet (${res.synced.conversations} chats, ${
        res.synced.projects
      } projects, ${res.synced.memories} memory summaries).`;
      setLastSyncSummary(summary);
      setFeedback(summary);
    } catch (err) {
      setSheetsModalError(
        err instanceof Error
          ? err.message
          : 'Failed to sync with Google Sheets.'
      );
    } finally {
      setSheetsSyncBusy(false);
    }
  };

  const handleDisconnectSheets = async () => {
    setSheetsDisconnectBusy(true);
    setFeedback(null);
    try {
      await onDisconnectGoogleSheet();
      setLastSyncSummary(null);
      setFeedback(
        'Google Sheet disconnected. Your data remains safely stored in Firestore and in your Google Sheet.'
      );
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to disconnect Google Sheet.'
      );
    } finally {
      setSheetsDisconnectBusy(false);
    }
  };

  const handleClear = async () => {
    setClearing(true);
    setFeedback(null);
    try {
      await onClearAllHistory();
      setConfirmClear(false);
      setFeedback('All private chat history cleared.');
    } catch (err) {
      setFeedback(
        err instanceof Error ? err.message : 'Unable to clear chat history.'
      );
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 bg-white">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900">
            Smartest Agent Settings
          </h2>
          <p className="text-xs text-slate-500">
            Manage your personal chat preferences, voice settings, Google Sheets indexed storage, and privacy controls.
          </p>
        </div>

        {feedback && (
          <div className="px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
            {feedback}
          </div>
        )}

        {/* Google Sheets Central Indexed Storage */}
        <div className="border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Table2 className="w-4 h-4" />
              </div>
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-bold text-slate-900">
                    Google Sheets Indexed Storage
                  </h3>
                  {connectedSheetId ? (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Connected</span>
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-slate-500">
                      Not connected yet
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Automatically creates and maintains your private 8-tab indexed Google Sheet (Users, Conversations, Messages, Memory, Projects &amp; Indexes) using your Google account — no manual API keys required.
                </p>
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
            {connectedSheetId ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold text-slate-800">
                      WorkFlow Studio — Smartest Agent Storage
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono truncate">
                      Sheet ID: {connectedSheetId}
                    </div>
                  </div>
                  {sheetUrl && (
                    <a
                      href={sheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap"
                    >
                      <span>Open Google Sheet</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                </div>

                {lastSyncSummary && (
                  <div className="text-[11px] text-emerald-700 font-medium">
                    {lastSyncSummary}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/70">
                  {hasSheetsToken ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSheetsModalError(null);
                        setShowSheetsConfirmModal(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Sync All to Google Sheets</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={sheetsAuthBusy}
                      onClick={() => void handleAuthorizeSheetsClick()}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <GoogleGIcon />
                      <span>
                        {sheetsAuthBusy
                          ? 'Authorizing...'
                          : 'Sign in with Google to Sync Session'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={sheetsDisconnectBusy}
                    onClick={() => void handleDisconnectSheets()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-slate-600 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>
                      {sheetsDisconnectBusy ? 'Disconnecting...' : 'Disconnect'}
                    </span>
                  </button>
                </div>

                {!hasSheetsToken && (
                  <p className="text-[11px] text-slate-500">
                    For your security, Google Sheets authorization stays in memory only for your active browser session. Click above to re-enable live syncing after a page reload.
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-slate-800">
                    {hasSheetsToken
                      ? 'Google Sheets Permission Active'
                      : 'Connect with your Google Account'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {hasSheetsToken
                      ? `Ready to create your private 8-tab spreadsheet and sync ${conversationsCount} chats & ${projectsCount} projects.`
                      : 'Sign in with Google once to create your 8-tab Smartest Agent database automatically.'}
                  </div>
                </div>

                {hasSheetsToken ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSheetsModalError(null);
                      setShowSheetsConfirmModal(true);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <Table2 className="w-3.5 h-3.5" />
                    <span>Create &amp; Sync Google Sheet</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={sheetsAuthBusy}
                    onClick={() => void handleAuthorizeSheetsClick()}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <GoogleGIcon />
                    <span>
                      {sheetsAuthBusy
                        ? 'Authorizing...'
                        : 'Sign in with Google'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Language & Chat Preferences */}
        <div className="border border-slate-200 rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">
            Language &amp; Chat Preferences
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Preferred Language
              </span>
              <select
                value={profile.preferredLanguage}
                onChange={(e) =>
                  void handleFieldChange({
                    preferredLanguage: e.target.value as AgentLanguageCode,
                  })
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
              >
                {LANGUAGE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Response Style
              </span>
              <select
                value={profile.responseStyle}
                onChange={(e) =>
                  void handleFieldChange({
                    responseStyle: e.target.value as AgentResponseStyle,
                  })
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
              >
                {RESPONSE_STYLE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-slate-100">
            <div>
              <div className="text-xs font-semibold text-slate-800">
                Personal Custom Instructions
              </div>
              <div className="text-[11px] text-slate-500">
                {profile.customPrompt.trim()
                  ? 'Active on Chat & Voice sessions'
                  : 'No custom instructions set yet'}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCustomize}
              className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              Edit Instructions
            </button>
          </div>
        </div>

        {/* Voice Preferences */}
        <div className="border border-slate-200 rounded-2xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-slate-900">
            Voice Preferences
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <label className="block space-y-1.5">
              <span className="text-xs font-medium text-slate-700">
                Default Voice Persona
              </span>
              <select
                value={profile.voiceName}
                onChange={(e) =>
                  void handleFieldChange({
                    voiceName: e.target.value as AgentVoiceName,
                  })
                }
                className="w-full px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.value} value={v.value}>
                    {v.label} — {v.note}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/40 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-slate-800">
                  Auto-save Voice Transcripts
                </div>
                <div className="text-[11px] text-slate-500">
                  Save spoken conversations to Chat History
                </div>
              </div>
              <input
                type="checkbox"
                checked={profile.autoSaveVoiceTranscript}
                onChange={(e) =>
                  void handleFieldChange({
                    autoSaveVoiceTranscript: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-blue-600 cursor-pointer"
              />
            </label>
          </div>
        </div>

        {/* Company Search Index & Engine Info */}
        <div className="border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Company Search Index
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                {indexedCount} indexed workspace records · Incremental + periodic sync enabled
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleSync()}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{syncing ? 'Syncing...' : 'Sync Index Now'}</span>
            </button>
          </div>

          {engineStatus && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-slate-100 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1">
                <div className="text-[11px] text-slate-500">Text Engine</div>
                <div className="font-semibold text-slate-900 font-mono">
                  {engineStatus.textEngine.provider} · {engineStatus.textEngine.model}
                </div>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {engineStatus.textEngine.configuredKeys > 0
                    ? `${engineStatus.textEngine.healthyKeys}/${engineStatus.textEngine.configuredKeys} server keys configured`
                    : 'No Groq keys configured in Settings > Secrets'}
                </div>
                {engineStatus.textEngine.warning && (
                  <div className="text-[11px] text-amber-700 leading-snug pt-0.5">
                    {engineStatus.textEngine.warning}
                  </div>
                )}
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1">
                <div className="text-[11px] text-slate-500">Voice Engine</div>
                <div className="font-semibold text-slate-900 font-mono">
                  {engineStatus.voiceEngine.provider} · {engineStatus.voiceEngine.preferredModel}
                </div>
                <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                  {engineStatus.voiceEngine.configuredKeys > 0
                    ? `${engineStatus.voiceEngine.healthyKeys}/${engineStatus.voiceEngine.configuredKeys} server voice keys ready`
                    : 'No Gemini voice keys configured in Settings > Secrets'}
                </div>
                {engineStatus.voiceEngine.warning && (
                  <div className="text-[11px] text-amber-700 leading-snug pt-0.5">
                    {engineStatus.voiceEngine.warning}
                  </div>
                )}
              </div>
              {engineStatus.storageEngine && (
                <div className="sm:col-span-2 p-3 rounded-xl bg-slate-50 border border-slate-200/70 space-y-1">
                  <div className="text-[11px] text-slate-500">
                    Private Indexed Storage &amp; Memory Architecture
                  </div>
                  <div className="font-semibold text-slate-900">
                    {engineStatus.storageEngine.configured || connectedSheetId
                      ? 'Google Sheets (8 Indexed Tabs) + Private Firestore'
                      : 'Private Indexed Firestore (Google Sheets Ready)'}
                  </div>
                  <div className="text-[11px] text-slate-500 leading-snug">
                    {engineStatus.storageEngine.note}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Privacy & Chat History Management */}
        <div className="border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex items-start gap-2.5">
            <Shield className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <h3 className="text-sm font-bold text-slate-900">
                Privacy &amp; Chat History
              </h3>
              <p className="text-xs text-slate-500">
                Every new conversation starts private to your account. Other authenticated members can only see individual conversations you explicitly publish to Public Chats.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
            <div className="text-xs text-slate-600 font-mono tabular-nums">
              {conversationsCount}{' '}
              {conversationsCount === 1 ? 'saved conversation' : 'saved conversations'}
            </div>

            {!confirmClear ? (
              <button
                type="button"
                disabled={conversationsCount === 0}
                onClick={() => setConfirmClear(true)}
                className="px-3.5 py-2 rounded-xl border border-red-200 text-red-700 hover:bg-red-50 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40"
              >
                Clear All Private Chats
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-100 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={clearing}
                  onClick={() => void handleClear()}
                  className="px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {clearing ? 'Clearing...' : 'Confirm Delete All'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Mandatory Confirmation Dialog Before Creating or Updating User's Google Sheet */}
      {showSheetsConfirmModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="sheets-confirm-title"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Table2 className="w-4 h-4 text-emerald-600" />
                <h3
                  id="sheets-confirm-title"
                  className="text-sm font-bold text-slate-900"
                >
                  {connectedSheetId
                    ? 'Confirm Google Sheets Sync'
                    : 'Confirm Creating Your Google Sheet'}
                </h3>
              </div>
              <button
                type="button"
                disabled={sheetsSyncBusy}
                onClick={() => setShowSheetsConfirmModal(false)}
                aria-label="Close confirmation dialog"
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer disabled:opacity-40"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-600">
              <p className="leading-relaxed">
                {connectedSheetId
                  ? 'This will update your connected Google Sheet with your latest Smartest Agent records:'
                  : 'This will create a new private Google Sheet in your Google Drive and sync your Smartest Agent records:'}
              </p>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2">
                <div className="font-semibold text-slate-900">
                  WorkFlow Studio — Smartest Agent Storage
                </div>
                <div className="text-[11px] text-slate-600">
                  <span className="font-semibold text-slate-700">8 Indexed Tabs: </span>
                  {SHEET_TABS_PREVIEW.join(', ')}
                </div>
                <div className="text-[11px] text-slate-600 font-mono tabular-nums">
                  Syncing {conversationsCount} conversations, {projectsCount}{' '}
                  projects, plus your profile &amp; memory summaries.
                </div>
              </div>

              <p className="text-[11px] text-slate-500">
                Only your own private Smartest Agent data will be written. No other Google Sheets in your account will be touched.
              </p>

              {sheetsModalError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs">
                  {sheetsModalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={sheetsSyncBusy}
                  onClick={() => setShowSheetsConfirmModal(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={sheetsSyncBusy}
                  onClick={() => void handleConfirmSheetsSync()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
                >
                  {sheetsSyncBusy && (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {sheetsSyncBusy
                      ? 'Syncing to Google Sheets...'
                      : connectedSheetId
                      ? 'Confirm & Sync'
                      : 'Confirm & Create Sheet'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
