import { Globe, Lock, ShieldCheck, X } from 'lucide-react';
import type { AgentConversation } from '../../types/agent';

interface ShareChatModalProps {
  conversation: AgentConversation | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onPublish: (conversation: AgentConversation) => Promise<void>;
  onRevoke: (conversation: AgentConversation) => Promise<void>;
}

export function ShareChatModal({
  conversation,
  busy,
  error,
  onClose,
  onPublish,
  onRevoke,
}: ShareChatModalProps) {
  if (!conversation) return null;

  const isPublic = conversation.visibility === 'public' && Boolean(conversation.shareId);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Share this Chat"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div className="flex items-center gap-2 min-w-0">
            {isPublic ? (
              <Globe className="w-4 h-4 text-blue-600 shrink-0" />
            ) : (
              <Lock className="w-4 h-4 text-red-600 shrink-0" />
            )}
            <h2 className="text-sm font-bold text-slate-900 truncate">
              Share this Chat
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
            <div className="text-xs text-slate-500">Selected conversation</div>
            <div className="text-sm font-semibold text-slate-900 truncate">
              {conversation.title}
            </div>
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              {conversation.messageCount}{' '}
              {conversation.messageCount === 1 ? 'message' : 'messages'} ·{' '}
              <span className={isPublic ? 'text-blue-700 font-medium' : 'text-red-600 font-medium'}>
                {isPublic ? 'Public to workspace members' : 'Personal / Private'}
              </span>
            </div>
          </div>

          <div className="space-y-2 text-xs text-slate-600 leading-relaxed">
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                Only this single conversation will appear in <strong>Public Chats</strong> for authenticated company members.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                Your other private chats, personal email address, and custom instructions remain strictly private.
              </span>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer whitespace-nowrap"
            >
              Cancel
            </button>

            {isPublic ? (
              <>
                <button
                  type="button"
                  onClick={() => void onPublish(conversation)}
                  disabled={busy}
                  className="px-3.5 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-xl transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {busy ? 'Updating...' : 'Sync Latest Messages'}
                </button>
                <button
                  type="button"
                  onClick={() => void onRevoke(conversation)}
                  disabled={busy}
                  className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
                >
                  {busy ? 'Revoking...' : 'Make Private'}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => void onPublish(conversation)}
                disabled={busy}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50"
              >
                {busy ? 'Publishing...' : 'Publish to Public Chats'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
