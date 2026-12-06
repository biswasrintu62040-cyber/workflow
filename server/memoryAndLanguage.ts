import type {
  FirestoreAgentMemoryDoc,
  FirestoreAgentProjectDoc,
  FirestoreConversationIndexDoc,
  UserAgentMemorySnapshot,
} from './firestoreRest.ts';
import {
  upsertAgentMemoryDoc,
  upsertConversationIndexDoc,
} from './firestoreRest.ts';
import {
  googleSheetsStorage,
  type UserSheetsAuth,
} from './googleSheetsStorage.ts';
import type { ToolExecutionOutput } from './companyRetrieval.ts';

export type ChatTurnSimple = {
  role: 'user' | 'assistant';
  content: string;
};

export type DetectedLanguageCode =
  | 'en'
  | 'hi'
  | 'hinglish'
  | 'bn'
  | 'mr'
  | 'ta'
  | 'te'
  | 'gu';

const DEVANAGARI_RE = /[\u0900-\u097F]/g;

// Strong unambiguous Romanized Hindi markers (1 match is enough)
const STRONG_HINGLISH_WORDS = new Set([
  'mujhe',
  'mujhko',
  'chahiye',
  'chahie',
  'batao',
  'bataiye',
  'samjhao',
  'banani',
  'banwana',
  'banwao',
  'kitna',
  'kitne',
  'kitni',
  'nahin',
  'nahi',
  'dikhao',
  'dikhana',
  'kaisa',
  'kaise',
  'kaisi',
  'kyunki',
  'kyuki',
  'lekin',
  'matlab',
  'pata',
  'paisa',
  'paise',
  'rupaye',
  'karna',
  'karni',
  'karo',
  'karwa',
  'humara',
  'hamara',
  'mera',
  'meri',
  'mere',
  'tumhara',
  'aapka',
  'apna',
  'apni',
  'bhi',
  'abhi',
  'theek',
  'thik',
  'haan',
  'yaar',
  'bhai',
  'behen',
  'chalo',
  'bolo',
  'bolna',
  'likho',
  'suno',
  'sono',
]);

// Secondary Hinglish words (need >= 2 matches to avoid English false positives)
const SOFT_HINGLISH_WORDS = new Set([
  'kya',
  'hai',
  'hain',
  'ho',
  'ka',
  'ki',
  'ke',
  'ko',
  'se',
  'mein',
  'mai',
  'pe',
  'par',
  'aur',
  'ya',
  'ek',
  'do',
  'aaj',
  'kal',
  'sab',
  'saab',
  'kuch',
  'woh',
  'yeh',
  'ye',
  'wo',
  'unka',
  'inka',
  'iski',
  'uski',
  'ji',
  'sirf',
  'bahut',
  'thoda',
  'zyada',
  'jyada',
  'wala',
  'wali',
  'wale',
  'raha',
  'rahi',
  'rahe',
  'gaya',
  'gayi',
  'hoga',
  'hogi',
  'honge',
]);

const STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'have',
  'has',
  'are',
  'was',
  'were',
  'will',
  'would',
  'could',
  'should',
  'about',
  'what',
  'when',
  'where',
  'which',
  'there',
  'their',
  'your',
  'also',
  'need',
  'want',
  'can',
  'add',
  'new',
  'get',
  'set',
  'use',
  'put',
  'now',
  'how',
  'why',
  'who',
  'all',
  'any',
  'but',
  'not',
  'out',
  'our',
  'you',
  'yes',
  'please',
  'tell',
  'show',
  'give',
  'make',
  'help',
  'just',
  'into',
  'more',
  'some',
  'very',
  'much',
  'than',
  'then',
  'them',
  'they',
  'been',
  'being',
  'here',
  'mujhe',
  'mera',
  'meri',
  'mere',
  'kya',
  'hai',
  'hain',
  'aur',
  'mein',
  'bhi',
  'karo',
  'karna',
  'chahiye',
  'batao',
  'मुझे',
  'एक',
  'है',
  'हैं',
  'को',
  'की',
  'के',
  'का',
  'में',
  'और',
  'से',
  'पर',
  'भी',
  'यह',
  'वह',
  'करना',
  'चाहिए',
]);

export function detectExplicitLanguageSwitch(
  text: string
): DetectedLanguageCode | null {
  const lower = text.toLowerCase();

  if (
    /\b(speak|reply|respond|answer|talk|switch|write|continue)\s+(only\s+)?(in\s+)?english\b/i.test(
      lower
    ) ||
    /\benglish\s+(mein|me|mai|main)\s+(bolo|batao|reply|likho|baat|jawab)\b/i.test(
      lower
    ) ||
    /अंग्रेजी\s*में|इंग्लिश\s*में/i.test(text)
  ) {
    return 'en';
  }

  if (
    /\b(speak|reply|respond|answer|talk|switch|write|continue)\s+(only\s+)?(in\s+)?hinglish\b/i.test(
      lower
    ) ||
    /\bhinglish\s+(mein|me|mai|main)\b/i.test(lower)
  ) {
    return 'hinglish';
  }

  if (
    /\b(speak|reply|respond|answer|talk|switch|write|continue)\s+(only\s+)?(in\s+)?hindi\b/i.test(
      lower
    ) ||
    /\bhindi\s+(mein|me|mai|main)\s+(bolo|batao|reply|likho|baat|jawab|samjhao)\b/i.test(
      lower
    ) ||
    /हिंदी\s*में|हिन्दी\s*में/i.test(text)
  ) {
    return 'hi';
  }

  return null;
}

export function detectUtteranceLanguage(text: string): 'hi' | 'hinglish' | 'en' {
  const trimmed = text.trim();
  if (!trimmed) return 'en';

  const devMatches = trimmed.match(DEVANAGARI_RE);
  if (devMatches && devMatches.length >= 2) {
    return 'hi';
  }

  const words = trimmed
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  let strongHits = 0;
  let softHits = 0;
  for (const w of words) {
    if (STRONG_HINGLISH_WORDS.has(w)) strongHits += 1;
    else if (SOFT_HINGLISH_WORDS.has(w)) softHits += 1;
  }

  if (strongHits >= 1 || softHits >= 2) {
    return 'hinglish';
  }

  return 'en';
}

export interface StickyLanguageResolution {
  effectiveLanguage: DetectedLanguageCode;
  explicitSwitch: boolean;
  shouldPersistPreference: boolean;
  directive: string;
}

export function buildLanguageDirective(
  lang: DetectedLanguageCode,
  stickyFromPriorTurn: boolean
): string {
  if (lang === 'hi') {
    return stickyFromPriorTurn
      ? 'STRICT LANGUAGE CONTINUITY: This conversation is in Hindi. Even though the user included English technical terms or an English follow-up sentence, you MUST continue responding in natural, clear Hindi (Devanagari script, keeping common tech terms natural) unless the user explicitly asks to switch to English.'
      : 'Respond in natural, clear Hindi (Devanagari script, keeping technical/business terms natural where appropriate). Maintain Hindi consistently across follow-up turns unless the user explicitly requests English.';
  }
  if (lang === 'hinglish') {
    return stickyFromPriorTurn
      ? 'STRICT LANGUAGE CONTINUITY: This conversation is in Hinglish. Even if the user writes an English technical follow-up, you MUST continue responding in natural, professional Hinglish (Hindi in Roman script mixed with English technical terms) unless the user explicitly asks to switch to pure English.'
      : 'Respond in natural, professional Hinglish (Hindi in Roman script mixed naturally with English technical/business terms). Maintain Hinglish consistently unless the user explicitly asks to switch languages.';
  }
  if (lang === 'en') {
    return 'Respond in clear, natural English. Stay in English consistently unless the user writes in Hindi/Hinglish or explicitly asks to switch languages.';
  }
  const map: Record<string, string> = {
    bn: 'Respond in natural Bengali.',
    mr: 'Respond in natural Marathi.',
    ta: 'Respond in natural Tamil.',
    te: 'Respond in natural Telugu.',
    gu: 'Respond in natural Gujarati.',
  };
  return map[lang] ?? 'Respond in clear, natural English.';
}

/**
 * Resolves the sticky conversation language so Hindi/Hinglish conversations
 * never accidentally flip to English when a user mentions English technical terms
 * (e.g., "I also need an admin dashboard." after "मुझे एक वेबसाइट बनानी है।").
 */
export function resolveStickyLanguage(params: {
  currentMessage: string;
  history: ChatTurnSimple[];
  storedConversationLang?: string | null;
  profilePreferredLang?: string | null;
  userMemoryLang?: string | null;
}): StickyLanguageResolution {
  const explicit = detectExplicitLanguageSwitch(params.currentMessage);
  if (explicit) {
    return {
      effectiveLanguage: explicit,
      explicitSwitch: true,
      shouldPersistPreference: true,
      directive: buildLanguageDirective(explicit, false),
    };
  }

  // Respect explicit user preference from Customize/Settings when non-auto
  const pref = params.profilePreferredLang ?? 'auto';
  if (
    pref &&
    pref !== 'auto' &&
    ['en', 'hi', 'hinglish', 'bn', 'mr', 'ta', 'te', 'gu'].includes(pref)
  ) {
    return {
      effectiveLanguage: pref as DetectedLanguageCode,
      explicitSwitch: false,
      shouldPersistPreference: false,
      directive: buildLanguageDirective(pref as DetectedLanguageCode, false),
    };
  }

  const currentDetected = detectUtteranceLanguage(params.currentMessage);

  // Determine established language of this conversation from stored index or prior user turns
  let establishedConvLang: 'hi' | 'hinglish' | 'en' | null = null;
  if (
    params.storedConversationLang === 'hi' ||
    params.storedConversationLang === 'hinglish' ||
    params.storedConversationLang === 'en'
  ) {
    establishedConvLang = params.storedConversationLang;
  }

  // Scan prior user messages in this conversation (most recent explicit switch or Hindi/Hinglish anchor)
  const priorUserMsgs = params.history.filter((m) => m.role === 'user');
  for (let i = priorUserMsgs.length - 1; i >= 0; i--) {
    const sw = detectExplicitLanguageSwitch(priorUserMsgs[i].content);
    if (sw && (sw === 'hi' || sw === 'hinglish' || sw === 'en')) {
      establishedConvLang = sw;
      break;
    }
  }

  if (!establishedConvLang && priorUserMsgs.length > 0) {
    let sawHi = false;
    let sawHinglish = false;
    for (const pm of priorUserMsgs) {
      const lang = detectUtteranceLanguage(pm.content);
      if (lang === 'hi') sawHi = true;
      else if (lang === 'hinglish') sawHinglish = true;
    }
    if (sawHi) establishedConvLang = 'hi';
    else if (sawHinglish) establishedConvLang = 'hinglish';
    else establishedConvLang = 'en';
  }

  // If the current turn is clearly Hindi or Hinglish, use it immediately
  if (currentDetected === 'hi' || currentDetected === 'hinglish') {
    return {
      effectiveLanguage: currentDetected,
      explicitSwitch: false,
      shouldPersistPreference: false,
      directive: buildLanguageDirective(currentDetected, false),
    };
  }

  // STICKY RULE: Current message looks English, but this conversation is already Hindi/Hinglish!
  if (establishedConvLang === 'hi' || establishedConvLang === 'hinglish') {
    return {
      effectiveLanguage: establishedConvLang,
      explicitSwitch: false,
      shouldPersistPreference: false,
      directive: buildLanguageDirective(establishedConvLang, true),
    };
  }

  // New conversation with English message: stay in English!
  // (We do NOT override a pure English chat just because an older chat was Hindi.)
  return {
    effectiveLanguage: 'en',
    explicitSwitch: false,
    shouldPersistPreference: false,
    directive: buildLanguageDirective('en', false),
  };
}

export function extractKeywords(text: string, maxKeywords = 16): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]+/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2 && w.length <= 36 && !STOPWORDS.has(w));

  const counts = new Map<string, number>();
  for (const token of normalized) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }

  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, maxKeywords)
    .map(([tok]) => tok);
}

function tokenizeWordsSet(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}\s_-]+/gu, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2)
  );
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export interface OptimizedContextResult {
  recentHistory: ChatTurnSimple[];
  activeConversationSummary: string;
  retrievedMemoryBlock: string;
  matchedProjectContext: string;
  metrics: {
    totalHistoryMessages: number;
    sentHistoryMessages: number;
    totalStoredMemories: number;
    injectedMemories: number;
    totalIndexedConversations: number;
    injectedPastConversations: number;
    estimatedFullTokens: number;
    estimatedOptimizedTokens: number;
    tokensSaved: number;
    savingsPct: number;
  };
}

const RECENT_WINDOW_MAX = 6;
const MAX_HISTORY_MSG_CHARS = 1200;

/**
 * Smart selective retrieval:
 * 1. Keeps only the last 6 messages of the active conversation (trimmed).
 * 2. Injects the active conversation's compact summary ONLY if older turns exist.
 * 3. Scores Memory Index + Conversation Index against current query keywords and
 *    injects ONLY matching snippets (deduplicated).
 * 4. Measures exact token savings compared to sending full history + all memory.
 */
export function buildOptimizedChatContext(params: {
  conversationId: string | null;
  currentMessage: string;
  fullHistory: ChatTurnSimple[];
  memorySnapshot: UserAgentMemorySnapshot;
  activeProjectId: string | null;
}): OptimizedContextResult {
  const queryKeywords = extractKeywords(params.currentMessage, 14);
  const queryLower = params.currentMessage.toLowerCase();

  // 1. Trim active conversation to recent window
  const recentHistory = params.fullHistory
    .slice(-RECENT_WINDOW_MAX)
    .map((m) => ({
      role: m.role,
      content: m.content.slice(0, MAX_HISTORY_MSG_CHARS),
    }));

  // 2. Active conversation summary (only when conversation has older turns or saved summary)
  const activeConvMemory = params.conversationId
    ? params.memorySnapshot.memories.find(
        (m) =>
          m.scope === 'conversation' &&
          m.conversationId === params.conversationId
      ) ?? null
    : null;

  const activeConversationSummary =
    activeConvMemory &&
    activeConvMemory.summary.trim() &&
    params.fullHistory.length > RECENT_WINDOW_MAX
      ? activeConvMemory.summary.trim().slice(0, 800)
      : '';

  // 3. Score user-scoped and other-conversation long-term memories selectively
  const memoryLines: string[] = [];
  const seenSnippets = new Set<string>();
  let injectedMemories = 0;

  // Always include compact durable user preferences if present (max 5 facts)
  const userProfileMem = params.memorySnapshot.memories.find(
    (m) => m.scope === 'user'
  );
  if (userProfileMem) {
    const compactFacts = userProfileMem.facts
      .map((f) => f.trim())
      .filter(Boolean)
      .slice(0, 5);
    if (compactFacts.length > 0) {
      const line = `User Preferences & Facts: ${compactFacts.join('; ')}`;
      seenSnippets.add(line.toLowerCase());
      memoryLines.push(line);
      injectedMemories += 1;
    }
  }

  // Score past conversation memories ONLY if query has meaningful keywords
  if (queryKeywords.length > 0) {
    const scoredMems = params.memorySnapshot.memories
      .filter(
        (m) =>
          m.scope === 'conversation' &&
          m.conversationId !== params.conversationId &&
          m.summary.trim().length > 0
      )
      .map((m) => {
        const words = tokenizeWordsSet(
          `${m.summary} ${m.facts.join(' ')} ${m.keywords.join(' ')}`
        );
        let score = 0;
        for (const kw of queryKeywords) {
          if (m.keywords.some((mk) => mk.toLowerCase() === kw)) score += 4;
          else if (words.has(kw)) score += 2;
        }
        return { mem: m, score };
      })
      .filter((x) => x.score >= 4)
      .sort((a, b) => b.score - a.score || b.mem.updatedAtMs - a.mem.updatedAtMs)
      .slice(0, 2);

    for (const { mem } of scoredMems) {
      const snippet = `Past Memory (${mem.conversationId?.slice(0, 8) ?? 'chat'}): ${mem.summary.slice(0, 280)}`;
      const key = snippet.toLowerCase();
      if (!seenSnippets.has(key)) {
        seenSnippets.add(key);
        memoryLines.push(snippet);
        injectedMemories += 1;
      }
    }
  }

  // 4. Score Conversation Index for past discussions ONLY when relevant
  let injectedPastConversations = 0;
  if (queryKeywords.length > 0) {
    const scoredConvs = params.memorySnapshot.conversationIndexes
      .filter(
        (c) =>
          c.conversationId !== params.conversationId &&
          (c.summaryPreview.trim().length > 0 || c.title.trim().length > 0)
      )
      .map((c) => {
        const words = tokenizeWordsSet(
          `${c.title} ${c.keywords.join(' ')} ${c.summaryPreview}`
        );
        let score = 0;
        if (queryLower.includes(c.title.toLowerCase()) && c.title.length >= 4) {
          score += 8;
        }
        for (const kw of queryKeywords) {
          if (c.keywords.some((ck) => ck.toLowerCase() === kw)) score += 4;
          else if (words.has(kw)) score += 2;
        }
        return { conv: c, score };
      })
      .filter((x) => x.score >= 4)
      .sort(
        (a, b) => b.score - a.score || b.conv.lastMessageAtMs - a.conv.lastMessageAtMs
      )
      .slice(0, 2);

    for (const { conv } of scoredConvs) {
      const snippet = `Related Past Chat "${conv.title}": ${conv.summaryPreview.slice(0, 220)}`;
      const key = snippet.toLowerCase();
      if (!seenSnippets.has(key)) {
        seenSnippets.add(key);
        memoryLines.push(snippet);
        injectedPastConversations += 1;
      }
    }
  }

  // 5. Relevant project lookup (only active project OR explicit query match)
  let matchedProjectContext = '';
  const activeProject = params.activeProjectId
    ? params.memorySnapshot.projects.find((p) => p.id === params.activeProjectId) ??
      null
    : null;

  if (activeProject) {
    matchedProjectContext = `Project "${activeProject.name}": ${activeProject.instructions || activeProject.description}`.trim();
  } else if (queryKeywords.length > 0 && params.memorySnapshot.projects.length > 0) {
    const bestProj = params.memorySnapshot.projects
      .map((p) => {
        const hay = `${p.name} ${p.description} ${p.instructions}`.toLowerCase();
        let score = 0;
        if (p.name.length >= 3 && queryLower.includes(p.name.toLowerCase())) {
          score += 8;
        }
        for (const kw of queryKeywords) {
          if (hay.includes(kw)) score += 2;
        }
        return { p, score };
      })
      .filter((x) => x.score >= 5)
      .sort((a, b) => b.score - a.score)[0];

    if (bestProj) {
      matchedProjectContext = `Referenced Project "${bestProj.p.name}": ${bestProj.p.instructions || bestProj.p.description}`.trim();
    }
  }

  const retrievedMemoryBlock = memoryLines.join('\n');

  // 6. Measure real token savings (full unindexed load vs selective indexed load)
  const fullHistoryChars = params.fullHistory.reduce(
    (sum, m) => sum + m.content.length,
    0
  );
  const fullMemoriesChars = params.memorySnapshot.memories.reduce(
    (sum, m) => sum + m.summary.length + m.facts.join(' ').length,
    0
  );
  const fullConvIdxChars = params.memorySnapshot.conversationIndexes.reduce(
    (sum, c) => sum + c.title.length + c.summaryPreview.length + c.keywords.join(' ').length,
    0
  );
  const fullProjectsChars = params.memorySnapshot.projects.reduce(
    (sum, p) => sum + p.name.length + p.description.length + p.instructions.length,
    0
  );

  const sentHistoryChars = recentHistory.reduce(
    (sum, m) => sum + m.content.length,
    0
  );
  const optimizedChars =
    sentHistoryChars +
    activeConversationSummary.length +
    retrievedMemoryBlock.length +
    matchedProjectContext.length;

  const fullChars =
    fullHistoryChars + fullMemoriesChars + fullConvIdxChars + fullProjectsChars;

  const estimatedFullTokens = Math.ceil(fullChars / 4);
  const estimatedOptimizedTokens = Math.ceil(optimizedChars / 4);
  const tokensSaved = Math.max(0, estimatedFullTokens - estimatedOptimizedTokens);
  const savingsPct =
    estimatedFullTokens > 0
      ? Math.round((tokensSaved / estimatedFullTokens) * 100)
      : 0;

  return {
    recentHistory,
    activeConversationSummary,
    retrievedMemoryBlock,
    matchedProjectContext,
    metrics: {
      totalHistoryMessages: params.fullHistory.length,
      sentHistoryMessages: recentHistory.length,
      totalStoredMemories: params.memorySnapshot.memories.length,
      injectedMemories,
      totalIndexedConversations: params.memorySnapshot.conversationIndexes.length,
      injectedPastConversations,
      estimatedFullTokens,
      estimatedOptimizedTokens,
      tokensSaved,
      savingsPct,
    },
  };
}

/**
 * Executes the on-demand `search_past_conversations_and_memory` tool strictly
 * scoped to the authenticated user's own indexed conversations, memories, and projects.
 */
export function executeMemorySearchTool(
  rawArgs: Record<string, unknown>,
  memorySnapshot: UserAgentMemorySnapshot,
  activeConversationId: string | null
): ToolExecutionOutput {
  const queryStr = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
  const maxResults =
    typeof rawArgs.limit === 'number'
      ? Math.min(8, Math.max(1, Math.round(rawArgs.limit)))
      : 5;

  const tokens = extractKeywords(queryStr, 12);
  const qLower = queryStr.toLowerCase();

  const matchingConversations = memorySnapshot.conversationIndexes
    .filter((c) => c.conversationId !== activeConversationId)
    .map((c) => {
      const hay = `${c.title} ${c.summaryPreview} ${c.keywords.join(' ')}`.toLowerCase();
      let score = tokens.length === 0 ? 1 : 0;
      if (qLower && hay.includes(qLower)) score += 10;
      for (const t of tokens) {
        if (c.keywords.some((ck) => ck.toLowerCase() === t)) score += 5;
        else if (hay.includes(t)) score += 2;
      }
      return { c, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.c.lastMessageAtMs - a.c.lastMessageAtMs)
    .slice(0, maxResults)
    .map(({ c }) => ({
      conversationId: c.conversationId,
      title: c.title,
      language: c.language,
      summary: c.summaryPreview || '(No summary yet)',
      keywords: c.keywords.slice(0, 8),
      messageCount: c.messageCount,
      lastMessageAt: new Date(c.lastMessageAtMs).toISOString(),
    }));

  const matchingMemories = memorySnapshot.memories
    .map((m) => {
      const hay = `${m.summary} ${m.facts.join(' ')} ${m.keywords.join(' ')}`.toLowerCase();
      let score = tokens.length === 0 ? 1 : 0;
      if (qLower && hay.includes(qLower)) score += 10;
      for (const t of tokens) {
        if (m.keywords.some((mk) => mk.toLowerCase() === t)) score += 5;
        else if (hay.includes(t)) score += 2;
      }
      return { m, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.m.updatedAtMs - a.m.updatedAtMs)
    .slice(0, maxResults)
    .map(({ m }) => ({
      scope: m.scope,
      conversationId: m.conversationId,
      summary: m.summary,
      facts: m.facts.slice(0, 6),
      detectedLanguage: m.detectedLanguage,
    }));

  const matchingProjects = memorySnapshot.projects
    .map((p: FirestoreAgentProjectDoc) => {
      const hay = `${p.name} ${p.description} ${p.instructions}`.toLowerCase();
      let score = tokens.length === 0 ? 1 : 0;
      if (qLower && hay.includes(qLower)) score += 8;
      for (const t of tokens) {
        if (hay.includes(t)) score += 2;
      }
      return { p, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(({ p }) => ({
      projectId: p.id,
      name: p.name,
      description: p.description,
      instructions: p.instructions,
    }));

  return {
    data: {
      query: queryStr,
      conversationsChecked: memorySnapshot.conversationIndexes.length,
      memoriesChecked: memorySnapshot.memories.length,
      matchingConversations,
      matchingMemories,
      matchingProjects,
    },
    sources: ['Private Conversation Index', 'Private Memory Index'],
  };
}

/**
 * Incrementally updates Conversation Index, Memory, Memory Index, and Google Sheets
 * ONLY when meaningful new content arrives — never duplicates memory entries.
 */
export async function updateIndexesAndMaybeSummarize(params: {
  uid: string;
  idToken: string;
  conversationId: string;
  title: string;
  projectId: string | null;
  mode: 'chat' | 'voice';
  detectedLanguage: DetectedLanguageCode;
  userMessage: string;
  assistantReply: string;
  recentHistory: ChatTurnSimple[];
  existingConvIndex: FirestoreConversationIndexDoc | null;
  existingConvMemory: FirestoreAgentMemoryDoc | null;
  existingUserMemory: FirestoreAgentMemoryDoc | null;
  sheetsAuth?: UserSheetsAuth | null;
  summarizeWithModel: (
    existingSummary: string,
    turnsText: string
  ) => Promise<{
    summary: string;
    userFacts: string[];
    keywords: string[];
  } | null>;
}): Promise<void> {
  const nowMs = Date.now();
  const combinedHistory: ChatTurnSimple[] = [
    ...params.recentHistory,
    { role: 'user', content: params.userMessage },
    { role: 'assistant', content: params.assistantReply },
  ];
  const totalCount = Math.max(
    combinedHistory.length,
    (params.existingConvIndex?.messageCount ?? 0) + 2
  );

  // Combine extracted keywords cleanly (deduplicated, bounded <= 18)
  const freshKeywords = extractKeywords(
    `${params.title} ${params.userMessage} ${params.assistantReply.slice(0, 500)}`,
    12
  );
  const mergedKeywords = Array.from(
    new Set([...(params.existingConvIndex?.keywords ?? []), ...freshKeywords])
  ).slice(0, 18);

  const fallbackPreview =
    params.existingConvMemory?.summary?.slice(0, 320) ||
    params.existingConvIndex?.summaryPreview ||
    `${params.userMessage.slice(0, 140)} — ${params.assistantReply.slice(0, 160)}`.slice(
      0,
      320
    );

  // 1. Always keep Conversation Index fresh (O(1) deterministic doc ID = conversationId)
  await upsertConversationIndexDoc(params.uid, params.idToken, params.conversationId, {
    title: params.title || params.userMessage.slice(0, 60) || 'Conversation',
    projectId: params.projectId,
    language: params.detectedLanguage,
    keywords: mergedKeywords,
    summaryPreview: fallbackPreview,
    messageCount: totalCount,
    lastMessageAtMs: nowMs,
  });

  // Mirror conversation + index + messages to Google Sheets (OAuth or Service Account)
  void googleSheetsStorage.syncConversationAndIndex(
    {
      conversationId: params.conversationId,
      userId: params.uid,
      projectId: params.projectId,
      title: params.title || params.userMessage.slice(0, 60) || 'Conversation',
      mode: params.mode,
      visibility: 'private',
      messageCount: totalCount,
      language: params.detectedLanguage,
      keywords: mergedKeywords,
      summaryPreview: fallbackPreview,
      lastMessageAtMs: nowMs,
    },
    params.sheetsAuth
  );

  void googleSheetsStorage.appendMessageRow(
    {
      messageId: `u_${params.conversationId.slice(0, 8)}_${nowMs}`,
      conversationId: params.conversationId,
      userId: params.uid,
      role: 'user',
      content: params.userMessage,
      mode: params.mode,
      sources: [],
    },
    params.sheetsAuth
  );
  void googleSheetsStorage.appendMessageRow(
    {
      messageId: `a_${params.conversationId.slice(0, 8)}_${nowMs + 1}`,
      conversationId: params.conversationId,
      userId: params.uid,
      role: 'assistant',
      content: params.assistantReply,
      mode: params.mode,
      sources: [],
    },
    params.sheetsAuth
  );

  // 2. Decide whether incremental memory summarization is warranted
  const covered = params.existingConvMemory?.messageCountCovered ?? 0;
  const delta = totalCount - covered;
  const shouldSummarize =
    (!params.existingConvMemory && totalCount >= 2) || delta >= 4;

  if (!shouldSummarize) return;

  const recentSnippet = combinedHistory
    .slice(-6)
    .map(
      (m) =>
        `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content.slice(0, 500)}`
    )
    .join('\n');

  const summaryOutput = await params.summarizeWithModel(
    params.existingConvMemory?.summary ?? '',
    recentSnippet
  );
  if (!summaryOutput || !summaryOutput.summary.trim()) return;

  const finalKeywords = Array.from(
    new Set([...mergedKeywords, ...summaryOutput.keywords])
  ).slice(0, 18);

  const convMemoryId = `mem_conv_${params.conversationId.slice(0, 110)}`;
  await upsertAgentMemoryDoc(params.uid, params.idToken, convMemoryId, {
    conversationId: params.conversationId,
    scope: 'conversation',
    summary: summaryOutput.summary,
    facts: summaryOutput.userFacts.slice(0, 10),
    keywords: finalKeywords,
    detectedLanguage: params.detectedLanguage,
    messageCountCovered: totalCount,
  });

  // Update Conversation Index preview with the crisp new summary
  await upsertConversationIndexDoc(params.uid, params.idToken, params.conversationId, {
    title: params.title || params.userMessage.slice(0, 60) || 'Conversation',
    projectId: params.projectId,
    language: params.detectedLanguage,
    keywords: finalKeywords,
    summaryPreview: summaryOutput.summary.slice(0, 340),
    messageCount: totalCount,
    lastMessageAtMs: nowMs,
  });

  void googleSheetsStorage.syncMemoryAndIndex(
    {
      memoryId: convMemoryId,
      userId: params.uid,
      conversationId: params.conversationId,
      scope: 'conversation',
      summary: summaryOutput.summary,
      facts: summaryOutput.userFacts.slice(0, 10),
      keywords: finalKeywords,
      detectedLanguage: params.detectedLanguage,
      messageCountCovered: totalCount,
    },
    params.sheetsAuth
  );

  // Merge durable user facts into the single deterministic user profile memory doc
  if (summaryOutput.userFacts.length > 0) {
    const existingFacts = params.existingUserMemory?.facts ?? [];
    const normalizedExisting = new Set(
      existingFacts.map((f) => f.toLowerCase().trim())
    );
    const mergedFacts = [...existingFacts];
    for (const fact of summaryOutput.userFacts) {
      const clean = fact.trim().slice(0, 220);
      if (clean && !normalizedExisting.has(clean.toLowerCase())) {
        normalizedExisting.add(clean.toLowerCase());
        mergedFacts.push(clean);
      }
    }
    const boundedFacts = mergedFacts.slice(-12);
    const userSummary = boundedFacts.join(' | ').slice(0, 1200);
    const userKeywords = extractKeywords(userSummary, 16);

    await upsertAgentMemoryDoc(params.uid, params.idToken, 'mem_user_profile', {
      conversationId: null,
      scope: 'user',
      summary: userSummary,
      facts: boundedFacts,
      keywords: userKeywords,
      detectedLanguage: params.detectedLanguage,
      messageCountCovered: (params.existingUserMemory?.messageCountCovered ?? 0) + delta,
    });

    void googleSheetsStorage.syncMemoryAndIndex(
      {
        memoryId: 'mem_user_profile',
        userId: params.uid,
        conversationId: null,
        scope: 'user',
        summary: userSummary,
        facts: boundedFacts,
        keywords: userKeywords,
        detectedLanguage: params.detectedLanguage,
        messageCountCovered:
          (params.existingUserMemory?.messageCountCovered ?? 0) + delta,
      },
      params.sheetsAuth
    );
  }
}
