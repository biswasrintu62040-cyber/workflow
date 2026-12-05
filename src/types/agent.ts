export const AGENT_LIMITS = {
  CUSTOM_PROMPT_MAX: 2000,
  PROJECT_NAME_MAX: 80,
  PROJECT_DESC_MAX: 300,
  PROJECT_INSTRUCTIONS_MAX: 1000,
  CONVERSATION_TITLE_MAX: 120,
  PREVIEW_MAX: 220,
  MESSAGE_CONTENT_MAX: 20000,
  PUBLIC_MESSAGES_MAX: 60,
  SOURCES_MAX: 8,
  SEARCHABLE_TEXT_MAX: 2500,
} as const;

export type AgentMode = 'chat' | 'voice';
export type AgentSubView =
  | 'chat'
  | 'explore'
  | 'projects'
  | 'customize'
  | 'settings'
  | 'public';

export type AgentLanguageCode =
  | 'auto'
  | 'en'
  | 'hi'
  | 'hinglish'
  | 'bn'
  | 'mr'
  | 'ta'
  | 'te'
  | 'gu';

export type AgentResponseStyle =
  | 'concise'
  | 'balanced'
  | 'detailed'
  | 'step_by_step';

export type AgentTone = 'professional' | 'friendly' | 'formal' | 'direct';

export type AgentVoiceName = 'Zephyr' | 'Kore' | 'Puck' | 'Charon' | 'Fenrir';

export interface AgentProfile {
  customPrompt: string;
  preferredLanguage: AgentLanguageCode;
  responseStyle: AgentResponseStyle;
  tone: AgentTone;
  voiceName: AgentVoiceName;
  autoSaveVoiceTranscript: boolean;
  googleSheetId?: string | null;
  updatedAtMs?: number;
}

export const DEFAULT_AGENT_PROFILE: AgentProfile = {
  customPrompt: '',
  preferredLanguage: 'auto',
  responseStyle: 'balanced',
  tone: 'professional',
  voiceName: 'Zephyr',
  autoSaveVoiceTranscript: true,
  googleSheetId: null,
};

export interface AgentProject {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  instructions: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AgentConversation {
  id: string;
  ownerId: string;
  title: string;
  visibility: 'private' | 'public';
  shareId: string | null;
  projectId: string | null;
  mode: AgentMode;
  lastMessagePreview: string;
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AgentMessage {
  id: string;
  ownerId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: AgentMode;
  sources: string[];
  createdAtMs: number;
}

export interface PublicChatMessageSnapshot {
  role: 'user' | 'assistant';
  content: string;
  createdAtMs: number;
}

export interface PublicChatRecord {
  id: string;
  shareId: string;
  ownerId: string;
  ownerLabel: string;
  conversationId: string;
  title: string;
  visibility: 'public';
  messages: PublicChatMessageSnapshot[];
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AgentEngineStatus {
  ok: boolean;
  textEngine: {
    provider: string;
    model: string;
    configuredKeys: number;
    healthyKeys: number;
    configuredKeyNames?: string[];
    warning?: string | null;
  };
  voiceEngine: {
    provider: string;
    preferredModel: string;
    configuredKeys: number;
    healthyKeys: number;
    configuredKeyNames?: string[];
    warning?: string | null;
  };
  storageEngine?: {
    configured: boolean;
    oauthReady?: boolean;
    userSheetConnected?: boolean;
    mode: 'google_sheets_and_firestore' | 'firestore_indexed_ready_for_sheets';
    worksheets: string[];
    initialized: boolean;
    note: string;
  };
}

export interface GoogleSheetsSyncResult {
  ok: boolean;
  spreadsheetId: string;
  spreadsheetUrl: string;
  created: boolean;
  synced: {
    projects: number;
    conversations: number;
    memories: number;
  };
}

export const LANGUAGE_OPTIONS: Array<{
  value: AgentLanguageCode;
  label: string;
}> = [
  { value: 'auto', label: 'Auto-detect (Hindi / English / Hinglish)' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi (हिन्दी)' },
  { value: 'hinglish', label: 'Hinglish' },
  { value: 'bn', label: 'Bengali (বাংলা)' },
  { value: 'mr', label: 'Marathi (मराठी)' },
  { value: 'ta', label: 'Tamil (தமிழ்)' },
  { value: 'te', label: 'Telugu (తెలుగు)' },
  { value: 'gu', label: 'Gujarati (ગુજરાતી)' },
];

export const RESPONSE_STYLE_OPTIONS: Array<{
  value: AgentResponseStyle;
  label: string;
  desc: string;
}> = [
  { value: 'concise', label: 'Short & Crisp', desc: 'Direct answers with minimal fluff' },
  { value: 'balanced', label: 'Balanced', desc: 'Clear structure with key context' },
  { value: 'detailed', label: 'Detailed', desc: 'Deep breakdown and full context' },
  { value: 'step_by_step', label: 'Step-by-Step', desc: 'Ordered action steps for tasks' },
];

export const TONE_OPTIONS: Array<{ value: AgentTone; label: string }> = [
  { value: 'professional', label: 'Professional' },
  { value: 'friendly', label: 'Friendly' },
  { value: 'formal', label: 'Formal' },
  { value: 'direct', label: 'Direct & Analytical' },
];

export const VOICE_OPTIONS: Array<{
  value: AgentVoiceName;
  label: string;
  note: string;
}> = [
  { value: 'Zephyr', label: 'Zephyr', note: 'Bright, natural conversational' },
  { value: 'Kore', label: 'Kore', note: 'Clear, balanced executive tone' },
  { value: 'Puck', label: 'Puck', note: 'Energetic, warm and quick' },
  { value: 'Charon', label: 'Charon', note: 'Calm, steady informative voice' },
  { value: 'Fenrir', label: 'Fenrir', note: 'Deep, confident delivery' },
];
