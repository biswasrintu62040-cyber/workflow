import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  ArrowUp,
  Check,
  Compass,
  Copy,
  Download,
  FolderKanban,
  Globe,
  Menu,
  MessageSquare,
  Mic,
  MoreVertical,
  Pencil,
  Search,
  Settings,
  Share2,
  SlidersHorizontal,
  Square,
  SquarePen,
  Table2,
  Trash2,
  X,
} from 'lucide-react';
import {
  clearGoogleSheetsAccessToken,
  signInWithGoogleSheets,
  subscribeGoogleSheetsToken,
} from '../../firebase';
import {
  mapAgentLanguageToSpeechLang,
  useSpeechToText,
  type SpeechRecognitionLangCode,
} from '../../hooks/useSpeechToText';
import {
  appendAgentMessage,
  bootstrapAndSyncGoogleSheet,
  clearAllAgentHistory,
  createAgentConversation,
  createAgentProject,
  deleteAgentConversation,
  deleteAgentProject,
  fetchAgentEngineHealth,
  publishConversationToPublic,
  requestAutoConversationTitle,
  resetAgentProfile,
  revokeConversationPublicShare,
  revokePublicChatRecordDirectly,
  saveAgentProfile,
  streamSmartestAgentChat,
  subscribeAgentConversations,
  subscribeAgentProfile,
  subscribeAgentProjects,
  subscribeConversationMessages,
  subscribePublicChats,
  updateAgentProject,
  updateConversationMeta,
} from '../../services/agentService';
import {
  DEFAULT_AGENT_PROFILE,
  type AgentConversation,
  type AgentEngineStatus,
  type AgentMessage,
  type AgentMode,
  type AgentProfile,
  type AgentProject,
  type AgentSubView,
  type PublicChatRecord,
} from '../../types/agent';
import {
  CustomizePanel,
  ExplorePanel,
  ProjectsPanel,
  PublicChatsPanel,
  SettingsPanel,
} from './AgentSubViews';
import { MarkdownContent } from './MarkdownContent';
import { ShareChatModal } from './ShareChatModal';
import { VoiceModePanel, type VoiceTranscriptEntry } from './VoiceModePanel';

interface SmartestAgentViewProps {
  user: User;
  indexedRecordsCount: number;
  onSyncIndexNow: () => Promise<void>;
  onOpenWorkspaceMenu: () => void;
  onShowToast: (message: string) => void;
}

const STARTER_PROMPTS = [
  'Summarize my Business Profit, Pending Payment, and Deal Not Final totals',
  'Show all clients with Payment Pending right now',
  "What is today's IST schedule and overdue client summary?",
  'Compare Website, Management, and Meta Ad performance',
];

function groupConversationsByRecency(conversations: AgentConversation[]) {
  const now = Date.now();
  const oneDay = 24 * 60 * 60 * 1000;
  const sevenDays = 7 * oneDay;

  const today: AgentConversation[] = [];
  const week: AgentConversation[] = [];
  const older: AgentConversation[] = [];

  for (const c of conversations) {
    const age = now - c.updatedAtMs;
    if (age < oneDay) today.push(c);
    else if (age < sevenDays) week.push(c);
    else older.push(c);
  }

  return [
    { label: 'Today', items: today },
    { label: 'Previous 7 days', items: week },
    { label: 'Older', items: older },
  ].filter((g) => g.items.length > 0);
}

class VoicePanelErrorBoundary extends Component<
  { onReset: () => void; children: ReactNode },
  { errorMessage: string | null }
> {
  state = { errorMessage: null as string | null };

  static getDerivedStateFromError(error: Error) {
    return {
      errorMessage: error?.message || 'Unable to open Voice mode on this browser.',
    };
  }

  render() {
    if (this.state.errorMessage) {
      return (
        <div className="flex-1 flex items-center justify-center p-6 bg-white">
          <div className="max-w-md w-full p-6 rounded-2xl border border-red-200 bg-red-50/60 text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-red-600 mx-auto" />
            <div className="text-sm font-bold text-slate-900">
              Voice Mode Error
            </div>
            <p className="text-xs text-red-700 leading-relaxed">
              {this.state.errorMessage}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  this.setState({ errorMessage: null });
                  this.props.onReset();
                }}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
              >
                Back to Chat
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function VoiceWaveformRecorder({
  speechPulse,
  micLevelRef,
  interimTranscript,
  speechLang,
  onChangeLanguage,
  onCancel,
  onStopAndWrite,
}: {
  speechPulse: number;
  micLevelRef: MutableRefObject<number>;
  interimTranscript: string;
  speechLang: SpeechRecognitionLangCode;
  onChangeLanguage: (lang: SpeechRecognitionLangCode) => void;
  onCancel: () => void;
  onStopAndWrite: () => void;
}) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pulseBoostRef = useRef(0);
  const pulseDecayTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setElapsedSec(0);
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (speechPulse === 0) return;
    pulseBoostRef.current = 0.75;
    if (pulseDecayTimerRef.current) {
      window.clearTimeout(pulseDecayTimerRef.current);
    }
    pulseDecayTimerRef.current = window.setTimeout(() => {
      pulseBoostRef.current = 0;
    }, 550);
  }, [speechPulse]);

  useEffect(() => {
    return () => {
      if (pulseDecayTimerRef.current) {
        window.clearTimeout(pulseDecayTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let smoothEnergy = 0.28;
    let lastTime = performance.now();

    const render = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = canvas.clientWidth || 200;
      const cssH = canvas.clientHeight || 36;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      const liveTarget = Math.min(
        1.0,
        Math.max(0.24, micLevelRef.current * 1.15, pulseBoostRef.current)
      );
      smoothEnergy += (liveTarget - smoothEnergy) * Math.min(1, dt * 10);
      phase += dt * (3.2 + smoothEnergy * 3.0);

      const midY = cssH / 2;
      const maxAmp = cssH * 0.4 * smoothEnergy;

      const drawWave = (
        freq: number,
        speedOffset: number,
        phaseShift: number,
        ampScale: number,
        strokeStyle: string,
        lineWidth: number
      ) => {
        ctx.beginPath();
        const steps = Math.max(40, Math.floor(cssW / 3));
        for (let i = 0; i <= steps; i++) {
          const t = i / steps;
          const x = t * cssW;
          const envelope = Math.pow(Math.sin(Math.PI * t), 1.35);
          const wave =
            Math.sin(t * Math.PI * 2 * freq - phase * speedOffset + phaseShift) * 0.68 +
            Math.sin(t * Math.PI * 2 * (freq * 1.65) - phase * (speedOffset * 1.25) + phaseShift) * 0.32;
          const y = midY + wave * maxAmp * ampScale * envelope;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = strokeStyle;
        ctx.lineWidth = lineWidth;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
      };

      drawWave(2.2, 0.85, 1.4, 0.72, 'rgba(100, 116, 139, 0.32)', 1.5);
      drawWave(2.8, 1.0, 0.0, 1.0, 'rgba(15, 23, 42, 0.88)', 2.1);

      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, [micLevelRef]);

  return (
    <div className="w-full space-y-2 py-0.5 px-1">
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <div className="inline-flex items-center gap-1.5 text-slate-600 font-medium min-w-0">
          <span
            aria-hidden="true"
            className="w-2 h-2 rounded-full bg-red-600 animate-pulse shrink-0"
          />
          <span className="font-mono tabular-nums text-slate-800 font-semibold shrink-0">
            {formatTimer(elapsedSec)}
          </span>
          <span className="text-slate-400 shrink-0">·</span>
          <span className="text-slate-500 truncate">
            {interimTranscript || 'Listening... speak clearly'}
          </span>
        </div>

        <select
          aria-label="Voice typing language"
          value={speechLang}
          onChange={(e) =>
            onChangeLanguage(e.target.value as SpeechRecognitionLangCode)
          }
          className="px-2 py-0.5 text-[11px] font-medium bg-slate-50 border border-slate-200 rounded-lg text-slate-700 focus:outline-none cursor-pointer shrink-0"
        >
          <option value="en-IN">Hinglish / EN-IN</option>
          <option value="hi-IN">Hindi (हिन्दी)</option>
          <option value="en-US">English (US)</option>
        </select>
      </div>

      <div className="flex items-center gap-2.5">
        <div
          aria-label="Recording voice waveform"
          className="flex-1 h-9 flex items-center overflow-hidden rounded-lg"
        >
          <canvas ref={canvasRef} className="w-full h-9 block" />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            title="Cancel recording"
            aria-label="Cancel recording"
            className="p-2 rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onStopAndWrite}
            title="Stop recording and convert to text"
            aria-label="Stop recording and convert to text"
            className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer"
          >
            <Check className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export function SmartestAgentView({
  user,
  indexedRecordsCount,
  onSyncIndexNow,
  onOpenWorkspaceMenu,
  onShowToast,
}: SmartestAgentViewProps) {
  const [mode, setMode] = useState<AgentMode>('chat');
  const [subView, setSubView] = useState<AgentSubView>('chat');
  const [agentSidebarOpen, setAgentSidebarOpen] = useState(false);

  const [profile, setProfile] = useState<AgentProfile>(DEFAULT_AGENT_PROFILE);
  const [projects, setProjects] = useState<AgentProject[]>([]);
  const [conversations, setConversations] = useState<AgentConversation[]>([]);
  const [publicChats, setPublicChats] = useState<PublicChatRecord[]>([]);
  const sessionConvKey = `wf_agent_active_conv_${user.uid}`;

  const [activeConversationId, setActiveConversationId] = useState<string | null>(
    () => {
      try {
        return sessionStorage.getItem(`wf_agent_active_conv_${user.uid}`) || null;
      } catch {
        return null;
      }
    }
  );
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [engineStatus, setEngineStatus] = useState<AgentEngineStatus | null>(null);

  const [chatSearch, setChatSearch] = useState('');
  const [composerText, setComposerText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [toolStatusLabel, setToolStatusLabel] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);

  const [renamingTitle, setRenamingTitle] = useState<string | null>(null);
  const [shareModalConversation, setShareModalConversation] =
    useState<AgentConversation | null>(null);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [hasSheetsToken, setHasSheetsToken] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const sendingLockRef = useRef(false);
  const preSendMsgCountRef = useRef<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const composerTextRef = useRef(composerText);
  composerTextRef.current = composerText;

  const speechToText = useSpeechToText({
    initialLang: mapAgentLanguageToSpeechLang(profile.preferredLanguage),
    getBaseText: () => composerTextRef.current,
    deferCommitUntilStop: true,
    onTextChange: (nextText) => {
      setComposerText(nextText);
      requestAnimationFrame(() => {
        const el = composerRef.current;
        if (el) {
          el.focus();
          el.style.height = 'auto';
          el.style.height = `${Math.min(144, el.scrollHeight)}px`;
        }
      });
    },
  });

  useEffect(() => {
    if (speechToText.isListening || speechToText.isTranscribing) return;
    const el = composerRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(144, el.scrollHeight)}px`;
  }, [composerText, speechToText.isListening, speechToText.isTranscribing]);

  useEffect(() => {
    try {
      if (activeConversationId) {
        sessionStorage.setItem(sessionConvKey, activeConversationId);
      } else {
        sessionStorage.removeItem(sessionConvKey);
      }
    } catch {
      // Ignore storage errors
    }
  }, [activeConversationId, sessionConvKey]);

  useEffect(() => {
    const unsubProfile = subscribeAgentProfile(user.uid, setProfile);
    const unsubProjects = subscribeAgentProjects(user.uid, setProjects);
    const unsubConvs = subscribeAgentConversations(user.uid, (list) => {
      setConversations(list);
      setActiveConversationId((prev) => {
        if (!prev) return null;
        return list.some((c) => c.id === prev) ? prev : null;
      });
    });
    const unsubPublic = subscribePublicChats(setPublicChats);

    void fetchAgentEngineHealth()
      .then(setEngineStatus)
      .catch(() => {
        // Non-fatal
      });

    return () => {
      unsubProfile();
      unsubProjects();
      unsubConvs();
      unsubPublic();
    };
  }, [user.uid]);

  useEffect(() => {
    return subscribeGoogleSheetsToken((token) => {
      setHasSheetsToken(Boolean(token));
    });
  }, []);

  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return;
    }
    const unsub = subscribeConversationMessages(
      user.uid,
      activeConversationId,
      setMessages
    );
    return () => unsub();
  }, [user.uid, activeConversationId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, streamingReply, toolStatusLabel]);

  useEffect(() => {
    if (!agentSidebarOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAgentSidebarOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [agentSidebarOpen]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) ?? null,
    [conversations, activeConversationId]
  );

  const filteredConversations = useMemo(() => {
    const q = chatSearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter(
      (c) =>
        c.title.toLowerCase().includes(q) ||
        c.lastMessagePreview.toLowerCase().includes(q)
    );
  }, [conversations, chatSearch]);

  const groupedHistory = useMemo(
    () => groupConversationsByRecency(filteredConversations),
    [filteredConversations]
  );

  const handleStartNewChat = (projectId: string | null = null) => {
    if (isStreaming) {
      abortRef.current?.abort();
    }
    setActiveConversationId(null);
    setActiveProjectId(projectId);
    setMessages([]);
    setStreamingReply('');
    setToolStatusLabel(null);
    setChatError(null);
    setLastFailedPrompt(null);
    setSubView('chat');
    setMode('chat');
    setAgentSidebarOpen(false);
    setTimeout(() => composerRef.current?.focus(), 40);
  };

  const handleSelectConversation = (conversationId: string) => {
    if (isStreaming) {
      abortRef.current?.abort();
    }
    const found = conversations.find((c) => c.id === conversationId);
    setActiveConversationId(conversationId);
    setActiveProjectId(found?.projectId ?? null);
    setStreamingReply('');
    setToolStatusLabel(null);
    setChatError(null);
    setSubView('chat');
    setMode('chat');
    setAgentSidebarOpen(false);
  };

  const handleSendMessage = async (
    overrideText?: string,
    options?: { isRetry?: boolean }
  ) => {
    if (sendingLockRef.current || isStreaming || speechToText.isTranscribing) return;

    let spokenIfListening = '';
    if (speechToText.isListening) {
      spokenIfListening = await speechToText.stop(true);
    }

    const rawInput =
      overrideText ?? (spokenIfListening || composerText);
    const text = rawInput.trim();
    if (!text) return;

    sendingLockRef.current = true;
    setChatError(null);
    setLastFailedPrompt(null);
    setComposerText('');
    if (composerRef.current) {
      composerRef.current.style.height = 'auto';
    }
    setSubView('chat');
    setMode('chat');

    let convId = activeConversationId;
    const isFirstTurn = !convId || messages.length === 0;
    const targetProjectId = activeConversation?.projectId ?? activeProjectId;
    const lastExistingMsg = messages[messages.length - 1];
    const alreadySavedUserMsg =
      Boolean(options?.isRetry) &&
      lastExistingMsg?.role === 'user' &&
      lastExistingMsg.content.trim() === text;

    const historySnapshot = (
      alreadySavedUserMsg ? messages.slice(0, -1) : messages
    ).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    preSendMsgCountRef.current = historySnapshot.length;

    try {
      if (!convId) {
        convId = await createAgentConversation(user.uid, {
          title: text.slice(0, 52),
          projectId: targetProjectId,
          mode: 'chat',
        });
        setActiveConversationId(convId);
      }

      const currentCount = activeConversation?.messageCount ?? messages.length;
      let userMsgAddedCount = currentCount;
      if (!alreadySavedUserMsg) {
        userMsgAddedCount = currentCount + 1;
        await appendAgentMessage(user.uid, convId, {
          role: 'user',
          content: text,
          mode: 'chat',
          sources: [],
          nextMessageCount: userMsgAddedCount,
        });
      }

      setIsStreaming(true);
      setStreamingReply('');
      setToolStatusLabel(null);
      const controller = new AbortController();
      abortRef.current = controller;

      let accum = '';
      const result = await streamSmartestAgentChat(
        {
          conversationId: convId,
          conversationTitle: activeConversation?.title ?? text.slice(0, 52),
          message: text,
          history: historySnapshot,
          projectId: targetProjectId,
        },
        {
          onToolStatus: (label) => setToolStatusLabel(label),
          onReset: () => {
            accum = '';
            setStreamingReply('');
          },
          onDelta: (chunk) => {
            setToolStatusLabel(null);
            accum += chunk;
            setStreamingReply(accum);
          },
          signal: controller.signal,
        }
      );

      const finalAnswer =
        result.text ||
        accum.trim() ||
        'I could not generate a response right now. Please try again.';

      await appendAgentMessage(user.uid, convId, {
        role: 'assistant',
        content: finalAnswer,
        mode: 'chat',
        sources: result.sources,
        nextMessageCount: userMsgAddedCount + 1,
      });

      setStreamingReply('');
      setToolStatusLabel(null);

      if (isFirstTurn) {
        const finalConvId = convId;
        void requestAutoConversationTitle(text, finalAnswer).then((autoTitle) => {
          if (autoTitle && finalConvId) {
            void updateConversationMeta(user.uid, finalConvId, {
              title: autoTitle,
            }).catch(() => {});
          }
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Smartest Agent could not complete that request.';
      if (!msg.toLowerCase().includes('abort')) {
        setChatError(msg);
        setLastFailedPrompt(text);
      }
    } finally {
      sendingLockRef.current = false;
      preSendMsgCountRef.current = null;
      setIsStreaming(false);
      setStreamingReply('');
      setToolStatusLabel(null);
      abortRef.current = null;
    }
  };

  const handleSaveVoiceTranscript = useCallback(
    async (entries: VoiceTranscriptEntry[]) => {
      if (entries.length === 0) return;
      let convId = activeConversationId;
      const firstUser =
        entries.find((e) => e.role === 'user')?.text ?? 'Voice Conversation';
      if (!convId) {
        convId = await createAgentConversation(user.uid, {
          title: `Voice: ${firstUser.slice(0, 44)}`,
          projectId: activeProjectId,
          mode: 'voice',
        });
        setActiveConversationId(convId);
      }

      let count = activeConversation?.messageCount ?? messages.length;
      for (const entry of entries) {
        if (!entry.text.trim()) continue;
        count += 1;
        await appendAgentMessage(user.uid, convId, {
          role: entry.role,
          content: entry.text,
          mode: 'voice',
          sources: [],
          nextMessageCount: count,
        });
      }
      onShowToast('Voice transcript saved to your private Chat History.');
    },
    [
      activeConversation?.messageCount,
      activeConversationId,
      activeProjectId,
      messages.length,
      onShowToast,
      user.uid,
    ]
  );

  const handlePublishChat = async (conv: AgentConversation) => {
    setShareBusy(true);
    setShareError(null);
    try {
      const loadedMsgs =
        conv.id === activeConversationId && messages.length > 0
          ? messages
          : undefined;
      await publishConversationToPublic(
        user.uid,
        user.displayName,
        conv,
        loadedMsgs
      );
      setShareModalConversation(null);
      onShowToast('Conversation published to Public Chats.');
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Unable to share conversation.'
      );
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeChat = async (conv: AgentConversation) => {
    if (!conv.shareId) return;
    setShareBusy(true);
    setShareError(null);
    try {
      await revokeConversationPublicShare(user.uid, conv.id, conv.shareId);
      setShareModalConversation(null);
      onShowToast('Public access revoked — conversation is Private again.');
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Unable to revoke public access.'
      );
    } finally {
      setShareBusy(false);
    }
  };

  const handleDeleteActiveConversation = async (conv: AgentConversation) => {
    try {
      await deleteAgentConversation(user.uid, conv);
      if (activeConversationId === conv.id) {
        setActiveConversationId(null);
        setMessages([]);
      }
      setAgentSidebarOpen(false);
      onShowToast('Conversation deleted.');
    } catch {
      onShowToast('Unable to delete conversation.');
    }
  };

  const handleConfirmRename = async () => {
    if (!activeConversation || renamingTitle === null) return;
    const trimmed = renamingTitle.trim();
    if (!trimmed) {
      setRenamingTitle(null);
      return;
    }
    try {
      await updateConversationMeta(user.uid, activeConversation.id, {
        title: trimmed,
      });
      onShowToast('Conversation renamed.');
    } finally {
      setRenamingTitle(null);
    }
  };

  const handleCopyMessage = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedMsgId(id);
      setTimeout(() => setCopiedMsgId(null), 1600);
    } catch {
      // Ignore
    }
  };

  const handleCopyFullConversation = async () => {
    if (messages.length === 0) return;
    const text = messages
      .map((m) => `${m.role === 'user' ? 'You' : 'Smartest Agent'}:\n${m.content}`)
      .join('\n\n---\n\n');
    try {
      await navigator.clipboard.writeText(text);
      onShowToast('Conversation copied to clipboard.');
    } catch {
      // Ignore
    }
    setAgentSidebarOpen(false);
  };

  const handleExportConversation = () => {
    if (messages.length === 0) {
      onShowToast('Nothing to export in this conversation yet.');
      return;
    }
    const title = activeConversation?.title || 'Smartest Agent Conversation';
    const safeFileName = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'smartest-agent-chat';

    const exportedBody = [
      `# ${title}`,
      `Exported: ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST`,
      `Messages: ${messages.length}`,
      '',
      ...messages.map(
        (m) =>
          `## ${m.role === 'user' ? 'You' : 'Smartest Agent'}\n\n${m.content}`
      ),
    ].join('\n\n---\n\n');

    const blob = new Blob([exportedBody], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${safeFileName}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setAgentSidebarOpen(false);
    onShowToast('Full conversation exported as Markdown.');
  };

  const handleAuthorizeGoogleSheets = async (): Promise<boolean> => {
    const res = await signInWithGoogleSheets();
    if (res.accessToken) {
      onShowToast('Google Sheets access authorized for this session.');
      return true;
    }
    return false;
  };

  const handleConfirmSyncGoogleSheets = async () => {
    const result = await bootstrapAndSyncGoogleSheet(profile.googleSheetId);
    await saveAgentProfile(user.uid, {
      ...profile,
      googleSheetId: result.spreadsheetId,
    });
    void fetchAgentEngineHealth()
      .then(setEngineStatus)
      .catch(() => {});
    onShowToast(
      result.created
        ? '8-tab Google Sheet created and synced.'
        : 'All Smartest Agent data synced to Google Sheets.'
    );
    return result;
  };

  const handleDisconnectGoogleSheet = async () => {
    clearGoogleSheetsAccessToken();
    await saveAgentProfile(user.uid, {
      ...profile,
      googleSheetId: null,
    });
    void fetchAgentEngineHealth()
      .then(setEngineStatus)
      .catch(() => {});
    onShowToast('Google Sheet disconnected.');
  };

  const isCurrentChatPublic =
    activeConversation?.visibility === 'public' &&
    Boolean(activeConversation?.shareId);

  const agentSidebarContent = (
    <div className="h-full w-72 sm:w-80 bg-slate-50 border-l border-slate-200 shadow-xl flex flex-col select-none">
      {/* Top Search & New Chat */}
      <div className="p-3.5 space-y-2.5 border-b border-slate-200/80 bg-white">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={chatSearch}
              onChange={(e) => setChatSearch(e.target.value)}
              placeholder="Search chats"
              aria-label="Search chats"
              className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>
          <button
            type="button"
            onClick={() => handleStartNewChat(null)}
            title="New chat"
            aria-label="New chat"
            className="p-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer shrink-0"
          >
            <SquarePen className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setAgentSidebarOpen(false)}
            aria-label="Close menu"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => handleStartNewChat(null)}
          className="w-full flex items-center gap-2 px-3 py-2 rounded-xl bg-slate-50 hover:bg-slate-100/80 border border-slate-200 text-xs font-semibold text-slate-900 transition-colors cursor-pointer"
        >
          <SquarePen className="w-3.5 h-3.5 text-blue-600" />
          <span>New Chat</span>
        </button>

        {/* ChatGPT-inspired compact section list (NO Images, Library, or Remote) */}
        <nav className="space-y-0.5 pt-1" aria-label="Smartest Agent sections">
          {(
            [
              { key: 'explore', label: 'Explore', icon: Compass },
              { key: 'projects', label: 'Projects', icon: FolderKanban },
              { key: 'customize', label: 'Customize', icon: SlidersHorizontal },
              { key: 'settings', label: 'Settings', icon: Settings },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = subView === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setSubView(item.key);
                  setAgentSidebarOpen(false);
                }}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-100 text-slate-900 font-semibold border border-slate-200/90'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 shrink-0 ${
                    active ? 'text-blue-600' : 'text-slate-400'
                  }`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Active Conversation Actions inside the 3-dots drawer */}
        {activeConversation && (
          <div className="pt-2 mt-1 border-t border-slate-100 space-y-0.5">
            <div className="px-2 pb-1 text-[11px] font-medium text-slate-400">
              Current Chat
            </div>
            <button
              type="button"
              onClick={() => {
                setAgentSidebarOpen(false);
                setRenamingTitle(activeConversation.title);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-slate-400" />
              <span>Rename Chat</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setAgentSidebarOpen(false);
                setShareError(null);
                setShareModalConversation(activeConversation);
              }}
              className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-blue-600" />
              <span>
                {isCurrentChatPublic
                  ? 'Manage Public Share'
                  : 'Share this Chat'}
              </span>
            </button>

            {projects.length > 0 && (
              <div className="px-2.5 py-1.5 space-y-1">
                <span className="text-[11px] text-slate-400">
                  Assign to Project
                </span>
                <select
                  value={activeConversation.projectId ?? ''}
                  onChange={(e) => {
                    const nextProj = e.target.value || null;
                    void updateConversationMeta(
                      user.uid,
                      activeConversation.id,
                      { projectId: nextProj }
                    ).then(() => {
                      setActiveProjectId(nextProj);
                      onShowToast(
                        nextProj
                          ? 'Moved conversation to project.'
                          : 'Removed from project.'
                      );
                    });
                    setAgentSidebarOpen(false);
                  }}
                  className="w-full px-2 py-1 text-xs border border-slate-200 rounded-lg bg-slate-50"
                >
                  <option value="">No project</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleCopyFullConversation()}
              className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5 text-slate-400" />
              <span>Copy Conversation</span>
            </button>

            <button
              type="button"
              onClick={handleExportConversation}
              className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-slate-700 hover:bg-slate-100 flex items-center gap-2 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-400" />
              <span>Export Chat (.md)</span>
            </button>

            <button
              type="button"
              onClick={() =>
                void handleDeleteActiveConversation(activeConversation)
              }
              className="w-full px-2.5 py-1.5 rounded-lg text-left text-xs text-red-600 hover:bg-red-50 flex items-center gap-2 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete Chat</span>
            </button>
          </div>
        )}
      </div>

      {/* Private Chat History List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-4">
        {groupedHistory.length === 0 ? (
          <div className="px-2 py-6 text-center text-[11px] text-slate-400">
            {chatSearch.trim()
              ? 'No chats match your search.'
              : 'Your private chat history will appear here.'}
          </div>
        ) : (
          groupedHistory.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-2 text-[11px] font-medium text-slate-400">
                {group.label}
              </div>
              {group.items.map((conv) => {
                const isActive =
                  subView === 'chat' && activeConversationId === conv.id;
                const isPublic =
                  conv.visibility === 'public' && Boolean(conv.shareId);
                return (
                  <div
                    key={conv.id}
                    className={`group flex items-center gap-1 rounded-lg transition-colors ${
                      isActive
                        ? 'bg-white border border-slate-200 shadow-2xs'
                        : 'hover:bg-white/80 border border-transparent'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectConversation(conv.id)}
                      className="flex-1 min-w-0 text-left px-2.5 py-2 cursor-pointer"
                    >
                      <div className="text-xs font-medium text-slate-800 truncate">
                        {conv.title}
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAgentSidebarOpen(false);
                        setShareError(null);
                        setShareModalConversation(conv);
                      }}
                      title={
                        isPublic
                          ? 'Shared in Public Chats (manage)'
                          : 'Share this Chat'
                      }
                      aria-label={`Share ${conv.title}`}
                      className={`p-1.5 mr-1 rounded-md transition-colors cursor-pointer shrink-0 ${
                        isPublic
                          ? 'text-blue-600 hover:bg-blue-50'
                          : 'text-slate-400 opacity-70 group-hover:opacity-100 hover:text-slate-800 hover:bg-slate-100'
                      }`}
                    >
                      <Share2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>

      {/* Compact Google Sheets Status Footer inside 3-dots Drawer */}
      <div className="p-3 border-t border-slate-200/80 bg-white">
        <button
          type="button"
          onClick={() => {
            setSubView('settings');
            setAgentSidebarOpen(false);
          }}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 text-xs transition-colors cursor-pointer"
        >
          <span className="inline-flex items-center gap-2 text-slate-700 font-medium truncate">
            <Table2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            <span className="truncate">Google Sheets</span>
          </span>
          <span
            className={`text-[11px] font-semibold shrink-0 ${
              profile.googleSheetId ? 'text-emerald-700' : 'text-blue-600'
            }`}
          >
            {profile.googleSheetId ? 'Connected' : 'Connect'}
          </span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex-1 min-w-0 h-screen flex overflow-hidden bg-white">
      {/* Agent Menu & History Drawer (PC & Mobile — opened via 3-dots button) */}
      {agentSidebarOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-slate-900/20 backdrop-blur-[1px]"
            onClick={() => setAgentSidebarOpen(false)}
          />
          <div className="relative z-10 h-full">{agentSidebarContent}</div>
        </div>
      )}

      {/* Main Smartest Agent Panel */}
      <div className="flex-1 min-w-0 flex flex-col h-full bg-white">
        {/* Clean Minimal Top Bar */}
        <header className="shrink-0 h-14 border-b border-slate-200 px-3 sm:px-5 flex items-center justify-between gap-2 bg-white">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onOpenWorkspaceMenu}
              className="lg:hidden p-2 -ml-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
              aria-label="Open workspace menu"
            >
              <Menu className="w-4 h-4" />
            </button>

            {/* Primary Mode Switch: Chat | Voice */}
            <div
              role="group"
              aria-label="Smartest Agent Mode"
              className="inline-flex items-center p-0.5 bg-slate-100 rounded-xl shrink-0"
            >
              <button
                type="button"
                onClick={() => {
                  setMode('chat');
                  setSubView('chat');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  subView === 'chat' && mode === 'chat'
                    ? 'bg-white text-slate-900 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Chat</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (speechToText.isListening) {
                    speechToText.cancel();
                  }
                  setMode('voice');
                  setSubView('chat');
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                  subView === 'chat' && mode === 'voice'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                <span>Voice</span>
              </button>
            </div>

            {/* Subtle Red Privacy Indicator near Chat Header */}
            <div className="hidden sm:flex items-center gap-1.5 pl-2 text-xs whitespace-nowrap shrink-0">
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full ${
                  isCurrentChatPublic ? 'bg-blue-600' : 'bg-red-600'
                }`}
              />
              <span
                className={
                  isCurrentChatPublic
                    ? 'text-blue-700 font-medium'
                    : 'text-red-700 font-medium'
                }
              >
                {isCurrentChatPublic ? 'Shared Public' : 'Personal / Private'}
              </span>
            </div>
          </div>

          {/* Top-Right Zone: Public Chats + Three-Dot Menu (⋮) */}
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setSubView((prev) => (prev === 'public' ? 'chat' : 'public'))
              }
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                subView === 'public'
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 hover:text-slate-900'
              }`}
            >
              <Globe className="w-3.5 h-3.5 text-blue-600" />
              <span>Public Chats</span>
              {publicChats.length > 0 && (
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {publicChats.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setAgentSidebarOpen((prev) => !prev)}
              aria-label="Open Smartest Agent menu and chat history"
              aria-expanded={agentSidebarOpen}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                agentSidebarOpen
                  ? 'bg-slate-100 text-slate-900'
                  : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              <MoreVertical className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Inline Rename Bar */}
        {renamingTitle !== null && activeConversation && (
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center gap-2">
            <input
              type="text"
              value={renamingTitle}
              onChange={(e) => setRenamingTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleConfirmRename();
                if (e.key === 'Escape') setRenamingTitle(null);
              }}
              autoFocus
              className="flex-1 px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            />
            <button
              type="button"
              onClick={() => void handleConfirmRename()}
              className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => setRenamingTitle(null)}
              className="px-2.5 py-1.5 rounded-lg text-xs text-slate-600 hover:bg-slate-200/70 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}

        {/* Active Content View */}
        {subView === 'customize' ? (
          <CustomizePanel
            profile={profile}
            onSave={(next) => saveAgentProfile(user.uid, next)}
            onReset={() => resetAgentProfile(user.uid, profile.googleSheetId)}
          />
        ) : subView === 'explore' ? (
          <ExplorePanel
            onRunPrompt={(prompt) => {
              handleStartNewChat(null);
              void handleSendMessage(prompt);
            }}
            onStartVoice={() => {
              if (speechToText.isListening) {
                speechToText.cancel();
              }
              setSubView('chat');
              setMode('voice');
            }}
          />
        ) : subView === 'projects' ? (
          <ProjectsPanel
            projects={projects}
            conversations={conversations}
            onCreateProject={async (vals) => {
              await createAgentProject(user.uid, vals);
              onShowToast('Project created.');
            }}
            onUpdateProject={async (id, vals) => {
              await updateAgentProject(user.uid, id, vals);
              onShowToast('Project updated.');
            }}
            onDeleteProject={async (project) => {
              const inProj = conversations.filter(
                (c) => c.projectId === project.id
              );
              await deleteAgentProject(user.uid, project.id, inProj);
              if (activeProjectId === project.id) setActiveProjectId(null);
              onShowToast('Project deleted.');
            }}
            onOpenConversation={handleSelectConversation}
            onNewChatInProject={(projectId) => handleStartNewChat(projectId)}
          />
        ) : subView === 'public' ? (
          <PublicChatsPanel
            currentUserId={user.uid}
            publicChats={publicChats}
            onRevokePublicChat={async (pub) => {
              await revokePublicChatRecordDirectly(user.uid, pub);
              onShowToast('Public chat revoked.');
            }}
            onBackToChat={() => setSubView('chat')}
          />
        ) : subView === 'settings' ? (
          <SettingsPanel
            profile={profile}
            engineStatus={engineStatus}
            indexedCount={indexedRecordsCount}
            conversationsCount={conversations.length}
            projectsCount={projects.length}
            hasSheetsToken={hasSheetsToken}
            onSaveProfile={(next) => saveAgentProfile(user.uid, next)}
            onOpenCustomize={() => setSubView('customize')}
            onSyncIndexNow={onSyncIndexNow}
            onAuthorizeGoogleSheets={handleAuthorizeGoogleSheets}
            onConfirmSyncGoogleSheets={handleConfirmSyncGoogleSheets}
            onDisconnectGoogleSheet={handleDisconnectGoogleSheet}
            onClearAllHistory={async () => {
              await clearAllAgentHistory(user.uid, conversations);
              setActiveConversationId(null);
              setMessages([]);
            }}
          />
        ) : mode === 'voice' ? (
          <VoicePanelErrorBoundary onReset={() => setMode('chat')}>
            <VoiceModePanel
              profile={profile}
              activeProjectId={activeConversation?.projectId ?? activeProjectId}
              onSaveTranscript={handleSaveVoiceTranscript}
              onSwitchToChat={() => setMode('chat')}
            />
          </VoicePanelErrorBoundary>
        ) : (
          /* Primary Text Chat Interface (Groq GPT-OSS-20B) */
          <div className="flex-1 flex flex-col min-h-0">
            {/* Mobile subtle privacy strip */}
            <div className="sm:hidden px-4 py-1.5 border-b border-slate-100 flex items-center justify-between text-[11px]">
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`w-2 h-2 rounded-full ${
                    isCurrentChatPublic ? 'bg-blue-600' : 'bg-red-600'
                  }`}
                />
                <span
                  className={
                    isCurrentChatPublic
                      ? 'text-blue-700 font-medium'
                      : 'text-red-700 font-medium'
                  }
                >
                  {isCurrentChatPublic ? 'Shared Public' : 'Personal / Private'}
                </span>
              </span>
              {activeProjectId && (
                <span className="text-slate-500 truncate max-w-[140px]">
                  {projects.find((p) => p.id === activeProjectId)?.name}
                </span>
              )}
            </div>

            {/* Messages Scroll Area */}
            <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6">
              {messages.length === 0 && !isStreaming ? (
                <div className="h-full max-w-2xl mx-auto flex flex-col items-center justify-center text-center space-y-6 py-8">
                  <div className="space-y-2">
                    <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                      Smartest Agent
                    </h1>
                    <p className="text-sm text-slate-500 max-w-md mx-auto">
                      Ask about your live Dashboard profit, pending payments, clients, Website, Management, or Meta Ad work.
                    </p>
                    {activeProjectId && (
                      <p className="text-xs text-blue-700 font-medium">
                        Active Project:{' '}
                        {projects.find((p) => p.id === activeProjectId)?.name}
                      </p>
                    )}
                  </div>

                  <div className="w-full grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void handleSendMessage(prompt)}
                        className="p-3.5 rounded-xl border border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70 text-left text-xs text-slate-700 leading-relaxed transition-colors cursor-pointer"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="max-w-3xl mx-auto space-y-5">
                  {messages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex ${
                        msg.role === 'user' ? 'justify-end' : 'justify-start'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        <div className="max-w-[82%] px-4 py-2.5 rounded-2xl bg-slate-900 text-white text-sm leading-relaxed whitespace-pre-wrap">
                          {msg.content}
                        </div>
                      ) : (
                        <div className="w-full max-w-full space-y-2 group">
                          <div className="py-1">
                            <MarkdownContent content={msg.content} />
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-slate-400">
                            <div className="truncate">
                              {msg.sources.length > 0 && (
                                <span>
                                  Sources: {msg.sources.join(' · ')}
                                </span>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyMessage(msg.id, msg.content)
                              }
                              className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-700 transition-colors cursor-pointer"
                            >
                              {copiedMsgId === msg.id ? (
                                <>
                                  <Check className="w-3 h-3 text-emerald-600" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="w-3 h-3" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  {isStreaming &&
                    !(
                      preSendMsgCountRef.current !== null &&
                      messages.length >= preSendMsgCountRef.current + 2 &&
                      messages[messages.length - 1]?.role === 'assistant'
                    ) && (
                      <div className="w-full space-y-2">
                        {toolStatusLabel && (
                          <div className="inline-flex items-center gap-2 text-xs text-blue-700 px-1">
                            <span className="w-3.5 h-3.5 border-2 border-blue-200 border-t-blue-600 rounded-full animate-spin" />
                            <span>{toolStatusLabel}</span>
                          </div>
                        )}
                        {streamingReply ? (
                          <div className="py-1">
                            <MarkdownContent content={streamingReply} />
                          </div>
                        ) : (
                          !toolStatusLabel && (
                            <div className="py-2 flex items-center gap-2 text-xs text-slate-500">
                              <span className="w-3.5 h-3.5 border-2 border-slate-200 border-t-slate-700 rounded-full animate-spin" />
                              <span>Smartest Agent is responding...</span>
                            </div>
                          )
                        )}
                      </div>
                    )}

                  {chatError && (
                    <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{chatError}</span>
                      </div>
                      {lastFailedPrompt && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleSendMessage(lastFailedPrompt, {
                              isRetry: true,
                            })
                          }
                          className="px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-700 font-semibold hover:bg-red-100 cursor-pointer shrink-0"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}

                  <div ref={messagesEndRef} />
                </div>
              )}
            </div>

            {/* Minimal ChatGPT-style Composer with Animated Voice Recording Waveform */}
            <div className="shrink-0 px-4 sm:px-6 pb-4 pt-2 bg-white">
              <div className="max-w-3xl mx-auto space-y-2">
                {speechToText.error && (
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{speechToText.error}</span>
                    </div>
                    <button
                      type="button"
                      onClick={speechToText.clearError}
                      aria-label="Dismiss voice typing message"
                      className="p-1 text-amber-700 hover:bg-amber-100 rounded-md cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <div
                  className={`border rounded-2xl transition-colors p-2 flex items-end gap-2 ${
                    speechToText.isListening || speechToText.isTranscribing
                      ? 'border-slate-300 bg-white'
                      : 'border-slate-200 bg-slate-50/50 focus-within:bg-white focus-within:border-slate-300'
                  }`}
                >
                  {speechToText.isListening ? (
                    <VoiceWaveformRecorder
                      speechPulse={speechToText.speechPulse}
                      micLevelRef={speechToText.micLevelRef}
                      interimTranscript={speechToText.interimTranscript}
                      speechLang={speechToText.speechLang}
                      onChangeLanguage={speechToText.changeLanguage}
                      onCancel={speechToText.cancel}
                      onStopAndWrite={() => {
                        void speechToText.stop(false);
                      }}
                    />
                  ) : speechToText.isTranscribing ? (
                    <div className="w-full py-2 px-2 flex items-center justify-between gap-2 text-xs text-slate-600">
                      <div className="inline-flex items-center gap-2">
                        <span className="w-3.5 h-3.5 border-2 border-slate-200 border-t-slate-800 rounded-full animate-spin shrink-0" />
                        <span>Converting voice to text...</span>
                      </div>
                    </div>
                  ) : (
                    <>
                      <textarea
                        ref={composerRef}
                        rows={1}
                        value={composerText}
                        onChange={(e) => {
                          setComposerText(e.target.value);
                          e.target.style.height = 'auto';
                          e.target.style.height = `${Math.min(144, e.target.scrollHeight)}px`;
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !e.shiftKey) {
                            e.preventDefault();
                            void handleSendMessage();
                          }
                        }}
                        placeholder="Ask Smartest Agent about your Dashboard, clients, or work..."
                        className="flex-1 max-h-36 min-h-[38px] px-2.5 py-2 text-sm bg-transparent text-slate-900 placeholder:text-slate-400 focus:outline-none resize-none"
                      />

                      <button
                        type="button"
                        onClick={() => void speechToText.start()}
                        disabled={isStreaming || speechToText.isTranscribing}
                        title="Voice Typing (Record & Transcribe)"
                        aria-label="Start Voice Typing (Speech-to-Text)"
                        className="p-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer shrink-0 disabled:opacity-40"
                      >
                        <Mic className="w-4 h-4" />
                      </button>

                      {isStreaming ? (
                        <button
                          type="button"
                          onClick={() => abortRef.current?.abort()}
                          aria-label="Stop response"
                          className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer shrink-0"
                        >
                          <Square className="w-4 h-4 fill-current" />
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!composerText.trim()}
                          onClick={() => void handleSendMessage()}
                          aria-label="Send message"
                          className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white transition-colors cursor-pointer disabled:opacity-35 shrink-0"
                        >
                          <ArrowUp className="w-4 h-4" />
                        </button>
                      )}
                    </>
                  )}
                </div>

                <div className="mt-1.5 flex items-center justify-between px-1 text-[11px] text-slate-400">
                  <span>
                    Text: GPT-OSS-20B · Voice: Gemini Live Audio
                  </span>
                  <span className="font-mono tabular-nums">
                    {indexedRecordsCount} indexed records
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Share Single Conversation Modal */}
      <ShareChatModal
        conversation={shareModalConversation}
        busy={shareBusy}
        error={shareError}
        onClose={() => {
          if (!shareBusy) {
            setShareModalConversation(null);
            setShareError(null);
          }
        }}
        onPublish={handlePublishChat}
        onRevoke={handleRevokeChat}
      />
    </div>
  );
}
