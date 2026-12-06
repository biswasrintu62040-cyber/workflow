import {
  GROQ_COMPANY_TOOLS,
  executeCompanyTool,
  type ToolExecutionOutput,
} from './companyRetrieval.ts';
import type { UserWorkspaceSnapshot } from './firestoreRest.ts';

const GROQ_CHAT_URL = 'https://api.groq.com/openai/v1/chat/completions';
const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions';

type TextKeyProvider = 'groq' | 'openrouter';

function cleanEnvValue(raw: string | undefined, varName: string): string {
  let val = (raw ?? '').trim();
  if (!val) return '';
  // Strip accidental "VAR_NAME=..." pasted into a secret value
  const prefix = `${varName}=`;
  if (val.startsWith(prefix)) {
    val = val.slice(prefix.length).trim();
  }
  // Strip wrapping single or double quotes
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function detectKeyProvider(apiKey: string): TextKeyProvider {
  if (apiKey.startsWith('sk-or-')) {
    return 'openrouter';
  }
  return 'groq';
}

interface GroqKeySlot {
  id: string;
  envName: string;
  apiKey: string;
  provider: TextKeyProvider;
  cooldownUntilMs: number;
  consecutiveFailures: number;
  invalid: boolean;
  lastError: string | null;
}

class GroqKeyManager {
  private slots: GroqKeySlot[] = [];
  private loadedSignature = '';

  private buildEnvSignature(): string {
    return [
      process.env.GROQ_API_KEY_1 ?? '',
      process.env.GROQ_API_KEY_2 ?? '',
      process.env.GROQ_API_KEY_3 ?? '',
      process.env.GROQ_API_KEY_4 ?? '',
      process.env.GROQ_API_KEY ?? '',
    ]
      .map((v) => String(v.length))
      .join('|');
  }

  private ensureLoaded(): void {
    const sig = this.buildEnvSignature();
    if (this.loadedSignature === sig && this.slots.length > 0) return;
    if (this.loadedSignature === sig && sig === '0|0|0|0|0') return;

    this.loadedSignature = sig;
    this.slots = [];

    const candidates: Array<[string, string | undefined]> = [
      ['GROQ_API_KEY_1', process.env.GROQ_API_KEY_1],
      ['GROQ_API_KEY_2', process.env.GROQ_API_KEY_2],
      ['GROQ_API_KEY_3', process.env.GROQ_API_KEY_3],
      ['GROQ_API_KEY_4', process.env.GROQ_API_KEY_4],
      ['GROQ_API_KEY', process.env.GROQ_API_KEY],
    ];

    const seen = new Set<string>();
    for (const [envName, raw] of candidates) {
      const key = cleanEnvValue(raw, envName);
      if (!key || key.startsWith('MY_') || seen.has(key)) continue;
      seen.add(key);
      this.slots.push({
        id: `text_slot_${this.slots.length + 1}`,
        envName,
        apiKey: key,
        provider: detectKeyProvider(key),
        cooldownUntilMs: 0,
        consecutiveFailures: 0,
        invalid: false,
        lastError: null,
      });
    }
  }

  public getModelId(): string {
    const raw = cleanEnvValue(process.env.GROQ_MODEL, 'GROQ_MODEL');
    if (!raw) return 'openai/gpt-oss-20b';
    // Normalize common shorthand ("GPT-OSS-20B" / "gpt-oss-20b") to the exact model ID
    if (raw.toLowerCase() === 'gpt-oss-20b') {
      return 'openai/gpt-oss-20b';
    }
    return raw;
  }

  public getPrimaryProviderLabel(): string {
    this.ensureLoaded();
    if (this.slots.length === 0) return 'Groq';
    const hasOpenRouter = this.slots.some((s) => s.provider === 'openrouter');
    const hasGroq = this.slots.some((s) => s.provider === 'groq');
    if (hasGroq && hasOpenRouter) return 'Groq / OpenRouter';
    return hasOpenRouter ? 'OpenRouter (Groq)' : 'Groq';
  }

  public getSafeStatus() {
    this.ensureLoaded();
    const now = Date.now();
    const healthyKeys = this.slots.filter(
      (s) => !s.invalid && s.cooldownUntilMs <= now
    ).length;
    const allInvalid =
      this.slots.length > 0 && this.slots.every((s) => s.invalid);

    let warning: string | null = null;
    if (this.slots.length === 0) {
      warning =
        'No text engine API keys configured. Add GROQ_API_KEY_1..4 in Settings > Secrets.';
    } else if (allInvalid) {
      warning =
        'All configured text API keys were rejected by the provider. Please verify GROQ_API_KEY_1..4 in Settings > Secrets.';
    }

    return {
      provider: this.getPrimaryProviderLabel(),
      model: this.getModelId(),
      configuredKeys: this.slots.length,
      healthyKeys,
      configuredKeyNames: this.slots.map((s) => s.envName),
      warning,
    };
  }

  private getOrderedCandidates(): GroqKeySlot[] {
    this.ensureLoaded();
    const now = Date.now();
    // Strictly start with the first available key (slot 1 -> slot 2 -> slot 3 -> slot 4)
    const ready = this.slots.filter(
      (s) => !s.invalid && s.cooldownUntilMs <= now
    );
    if (ready.length > 0) return ready;

    // If all non-invalid keys are in cooldown, pick the one whose cooldown expires earliest
    const cooling = this.slots
      .filter((s) => !s.invalid)
      .sort((a, b) => a.cooldownUntilMs - b.cooldownUntilMs);
    return cooling;
  }

  private markSuccess(slot: GroqKeySlot): void {
    slot.consecutiveFailures = 0;
    slot.cooldownUntilMs = 0;
    slot.invalid = false;
    slot.lastError = null;
  }

  private markRateLimitOrTempFailure(
    slot: GroqKeySlot,
    status: number,
    retryAfterSec: number | null,
    reason: string
  ): void {
    slot.consecutiveFailures += 1;
    slot.lastError = reason.slice(0, 200);
    const backoffMs =
      retryAfterSec !== null && Number.isFinite(retryAfterSec)
        ? Math.min(180_000, Math.max(5_000, retryAfterSec * 1000))
        : Math.min(
            120_000,
            15_000 * Math.pow(2, Math.min(3, slot.consecutiveFailures - 1))
          );
    slot.cooldownUntilMs =
      Date.now() +
      (status === 429 || status === 402
        ? backoffMs
        : Math.min(backoffMs, 20_000));
    console.warn(
      `[SmartestAgent/Text] ${slot.envName} (${slot.provider}) temporary failure (HTTP ${status}); cooling down ${Math.round(
        (slot.cooldownUntilMs - Date.now()) / 1000
      )}s`
    );
  }

  private markInvalid(slot: GroqKeySlot, reason: string): void {
    slot.invalid = true;
    slot.lastError = reason.slice(0, 200);
    console.error(
      `[SmartestAgent/Text] ${slot.envName} (${slot.provider}) rejected (${reason.slice(0, 120)})`
    );
  }

  private buildRequestForSlot(
    slot: GroqKeySlot,
    baseBody: Record<string, unknown>
  ): { url: string; headers: Record<string, string>; body: Record<string, unknown> } {
    if (slot.provider === 'openrouter') {
      const openRouterBody: Record<string, unknown> = { ...baseBody };
      // Normalize token limit and reasoning parameters for OpenRouter compatibility
      if (typeof openRouterBody.max_completion_tokens === 'number') {
        openRouterBody.max_tokens = openRouterBody.max_completion_tokens;
        delete openRouterBody.max_completion_tokens;
      }
      if (typeof openRouterBody.reasoning_effort === 'string') {
        openRouterBody.reasoning = { effort: openRouterBody.reasoning_effort };
        delete openRouterBody.reasoning_effort;
      }
      // Prioritize Groq hosting for openai/gpt-oss-20b with automatic provider fallback
      openRouterBody.provider = {
        order: ['Groq'],
        allow_fallbacks: true,
      };
      const headers: Record<string, string> = {
        Authorization: `Bearer ${slot.apiKey}`,
        'Content-Type': 'application/json',
        'X-Title': 'WorkFlow Studio Smartest Agent',
      };
      const appUrl = (process.env.APP_URL ?? '').trim();
      if (appUrl && !appUrl.startsWith('MY_')) {
        headers['HTTP-Referer'] = appUrl;
      }
      return {
        url: OPENROUTER_CHAT_URL,
        headers,
        body: openRouterBody,
      };
    }

    return {
      url: GROQ_CHAT_URL,
      headers: {
        Authorization: `Bearer ${slot.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: baseBody,
    };
  }

  private buildAuthRejectedMessage(): string {
    const names = this.slots.map((s) => s.envName).join(', ');
    return `All configured text API keys (${names}) were rejected with 401 Invalid API Key. Please check your API keys in Settings > Secrets.`;
  }

  public async transcribeAudioFast(params: {
    base64Audio: string;
    mimeType: string;
    languageHint?: string;
  }): Promise<{ text: string; model: string } | null> {
    this.ensureLoaded();
    const now = Date.now();
    const groqSlots = this.slots.filter(
      (s) => s.provider === 'groq' && !s.invalid && s.cooldownUntilMs <= now
    );
    if (groqSlots.length === 0) return null;

    const cleanMime = params.mimeType.split(';')[0]?.trim().toLowerCase() || 'audio/webm';
    const ext = cleanMime.includes('mp4')
      ? 'm4a'
      : cleanMime.includes('ogg')
        ? 'ogg'
        : cleanMime.includes('wav')
          ? 'wav'
          : cleanMime.includes('mp3') || cleanMime.includes('mpeg')
            ? 'mp3'
            : 'webm';
    const audioBuffer = Buffer.from(params.base64Audio, 'base64');
    if (audioBuffer.length < 16) return null;

    for (const slot of groqSlots) {
      try {
        const form = new FormData();
        form.append(
          'file',
          new Blob([audioBuffer], { type: cleanMime }),
          `speech.${ext}`
        );
        form.append('model', 'whisper-large-v3-turbo');
        form.append('response_format', 'json');
        if (params.languageHint === 'hi-IN') {
          form.append('language', 'hi');
        } else if (params.languageHint === 'en-US') {
          form.append('language', 'en');
        } else {
          form.append('prompt', 'Hinglish, Hindi and English mixed conversation.');
        }

        const resp = await fetch(
          'https://api.groq.com/openai/v1/audio/transcriptions',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${slot.apiKey}`,
            },
            body: form,
            signal: AbortSignal.timeout(3500),
          }
        );

        if (resp.ok) {
          const json = (await resp.json()) as { text?: string };
          this.markSuccess(slot);
          return {
            text: typeof json.text === 'string' ? json.text.trim() : '',
            model: 'whisper-large-v3-turbo',
          };
        }

        if (resp.status === 401 || resp.status === 403) {
          this.markInvalid(slot, `HTTP ${resp.status}`);
          continue;
        }
        if (resp.status === 429 || resp.status >= 500) {
          this.markRateLimitOrTempFailure(slot, resp.status, 15, `HTTP ${resp.status}`);
          continue;
        }
      } catch {
        // Fall through cleanly to Gemini transcription
      }
    }
    return null;
  }

  /**
   * Executes an openai/gpt-oss-20b Chat Completions request with deterministic key failover.
   * NEVER rotates on 400/422 invalid requests; NEVER falls back to Gemini (Voice only).
   */
  public async fetchWithFailover(
    body: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ response: Response; slotEnvName: string }> {
    this.ensureLoaded();

    if (this.slots.length === 0) {
      throw new Error(
        'Text engine is not configured. Add GROQ_API_KEY_1 (and optional GROQ_API_KEY_2..4) in Settings > Secrets to enable GPT-OSS-20B chat.'
      );
    }

    const candidates = this.getOrderedCandidates();
    if (candidates.length === 0) {
      throw new Error(this.buildAuthRejectedMessage());
    }

    let lastFailureMessage =
      'All configured text API keys are currently unavailable.';
    let authRejections = 0;

    for (const slot of candidates) {
      if (signal?.aborted) {
        throw new Error('Request cancelled by user.');
      }

      try {
        const reqSpec = this.buildRequestForSlot(slot, body);
        const resp = await fetch(reqSpec.url, {
          method: 'POST',
          headers: reqSpec.headers,
          body: JSON.stringify(reqSpec.body),
          signal,
        });

        if (resp.ok) {
          this.markSuccess(slot);
          return { response: resp, slotEnvName: slot.envName };
        }

        const errText = await resp.text().catch(() => '');
        let errDetail = errText.slice(0, 220);
        try {
          const parsed = JSON.parse(errText) as {
            error?: { message?: string };
          };
          if (parsed.error?.message) errDetail = parsed.error.message;
        } catch {
          // Keep raw snippet
        }

        // Ordinary invalid requests (400/422) MUST NOT trigger key rotation
        if (resp.status === 400 || resp.status === 422) {
          console.error(
            `[SmartestAgent/Text] Request validation error (${resp.status}) on ${slot.envName}: ${errDetail}`
          );
          throw new Error(`Chat request error (${resp.status}): ${errDetail}`);
        }

        if (resp.status === 401 || resp.status === 403) {
          authRejections += 1;
          this.markInvalid(slot, `HTTP ${resp.status}: ${errDetail}`);
          lastFailureMessage = this.buildAuthRejectedMessage();
          continue;
        }

        if (resp.status === 402 || resp.status === 429 || resp.status >= 500) {
          const retryAfterHeader = resp.headers.get('retry-after');
          const retryAfterSec = retryAfterHeader
            ? Number(retryAfterHeader)
            : null;
          this.markRateLimitOrTempFailure(
            slot,
            resp.status,
            retryAfterSec,
            `HTTP ${resp.status}: ${errDetail}`
          );
          lastFailureMessage =
            resp.status === 402 || resp.status === 429
              ? 'All configured text API keys have reached their rate limit or quota. Please try again shortly.'
              : `Text AI service temporarily unavailable (${resp.status}).`;
          continue;
        }

        throw new Error(`Text AI API error (${resp.status}): ${errDetail}`);
      } catch (err) {
        if (signal?.aborted) {
          throw new Error('Request cancelled.');
        }
        const msg = err instanceof Error ? err.message : String(err);
        // Do not retry non-rotatable client errors
        if (
          msg.startsWith('Chat request error (400)') ||
          msg.startsWith('Chat request error (422)')
        ) {
          throw err;
        }
        this.markRateLimitOrTempFailure(slot, 503, 10, msg);
        lastFailureMessage = msg;
      }
    }

    if (authRejections > 0 && authRejections === candidates.length) {
      throw new Error(this.buildAuthRejectedMessage());
    }

    throw new Error(lastFailureMessage);
  }
}

export const groqManager = new GroqKeyManager();

export interface ChatTurnMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

export interface StreamGroqChatParams {
  systemPrompt: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userMessage: string;
  getWorkspaceSnapshot: () => Promise<UserWorkspaceSnapshot>;
  searchMemory?: (args: Record<string, unknown>) => ToolExecutionOutput;
  onToolStatus: (label: string) => void;
  onDelta: (textChunk: string) => void;
  onResetDraft?: () => void;
  signal?: AbortSignal;
}

export interface StreamGroqChatResult {
  fullText: string;
  sources: string[];
  model: string;
}

const TOOL_LABELS: Record<string, string> = {
  get_dashboard_summary: 'Checking Dashboard profit & deal totals...',
  search_company_records: 'Searching indexed company records...',
  list_records_by_status: 'Fetching filtered client status list...',
  get_today_activity: "Checking today's IST schedule & activity...",
  search_past_conversations_and_memory:
    'Searching your private memory & conversation index...',
};

/**
 * Detects runaway consecutive token/word/phrase repetition inside streaming output.
 */
function hasRunawayRepetition(text: string): boolean {
  if (text.length < 40) return false;
  const tail = text.slice(-420);
  // 1. Same word (2+ chars) repeated 5+ times in a row
  if (/(\b[\p{L}\p{N}_-]{2,}\b)(?:[\s,;:।.-]+\1){4,}/iu.test(tail)) {
    return true;
  }
  // 2. Same short phrase/segment (6..45 chars) repeated 4+ times consecutively
  if (/(.{6,45}?)(?:\s*\1){3,}/s.test(tail)) {
    return true;
  }
  return false;
}

/**
 * Cleans up accidental consecutive repeated words, phrases, or duplicate lines in model output.
 */
function sanitizeRepetitiveOutput(raw: string): string {
  let cleaned = raw.trim();
  if (!cleaned) return '';

  // Collapse 4+ consecutive identical words down to 1
  cleaned = cleaned.replace(
    /(\b[\p{L}\p{N}_-]{2,}\b)(?:[ \t]+\1){3,}/giu,
    '$1'
  );

  // Collapse 3+ consecutive identical multi-word phrases (6..60 chars)
  cleaned = cleaned.replace(/(.{6,60}?)(?:\s+\1){2,}/gs, '$1');

  // Remove immediate duplicate consecutive non-empty lines (ignoring markdown dividers/code)
  const lines = cleaned.split('\n');
  const outLines: string[] = [];
  let prevNonEmptyNorm = '';
  let repeatCount = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      outLines.push(line);
      repeatCount = 0;
      continue;
    }
    const norm = trimmed.toLowerCase().replace(/\s+/g, ' ');
    if (norm === prevNonEmptyNorm && norm.length >= 4 && !/^[-|=`#*]+$/.test(norm)) {
      repeatCount += 1;
      if (repeatCount >= 1) {
        continue;
      }
    } else {
      prevNonEmptyNorm = norm;
      repeatCount = 0;
    }
    outLines.push(line);
  }

  return outLines.join('\n').trim();
}

/**
 * Streams a Groq openai/gpt-oss-20b response with automatic backend tool execution
 * against the user's real Firestore Dashboard/Work data and private memory index.
 */
export async function streamGroqChat(
  params: StreamGroqChatParams
): Promise<StreamGroqChatResult> {
  const model = groqManager.getModelId();
  const collectedSources = new Set<string>();

  // Keep conversation context compact (up to 6 recent turns trimmed) for token efficiency
  const trimmedHistory = params.history.slice(-6).map((m) => ({
    role: m.role,
    content: m.content.slice(0, 1600),
  }));

  const messages: ChatTurnMessage[] = [
    { role: 'system', content: params.systemPrompt },
    ...trimmedHistory,
    { role: 'user', content: params.userMessage.slice(0, 6000) },
  ];

  let cachedSnapshot: UserWorkspaceSnapshot | null = null;
  const MAX_TOOL_ROUNDS = 3;

  for (let round = 0; round <= MAX_TOOL_ROUNDS; round++) {
    const allowTools = round < MAX_TOOL_ROUNDS;
    const basePayload: Record<string, unknown> = {
      model,
      messages,
      stream: true,
      temperature: 0.45,
      reasoning_effort: 'low',
      frequency_penalty: 0.45,
      presence_penalty: 0.25,
      max_completion_tokens: 4096,
      ...(allowTools
        ? { tools: GROQ_COMPANY_TOOLS, tool_choice: 'auto' }
        : {}),
    };

    let response: Response;
    try {
      const res = await groqManager.fetchWithFailover(basePayload, params.signal);
      response = res.response;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      // Safe fallback if a provider rejects optional penalty/reasoning params with 400
      if (msg.startsWith('Chat request error (400)')) {
        const fallbackPayload = { ...basePayload };
        delete fallbackPayload.frequency_penalty;
        delete fallbackPayload.presence_penalty;
        delete fallbackPayload.reasoning_effort;
        const res = await groqManager.fetchWithFailover(
          fallbackPayload,
          params.signal
        );
        response = res.response;
      } else {
        throw err;
      }
    }

    if (!response.body) {
      throw new Error('Groq returned an empty response stream.');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let contentAccum = '';
    let stoppedForLoop = false;
    const toolCallsByIndex = new Map<
      number,
      { id: string; name: string; argumentsStr: string }
    >();

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;

        let parsed: {
          choices?: Array<{
            delta?: {
              content?: string | null;
              tool_calls?: Array<{
                index: number;
                id?: string;
                function?: { name?: string; arguments?: string };
              }>;
            };
          }>;
        };
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }

        const delta = parsed.choices?.[0]?.delta;
        if (!delta) continue;

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          contentAccum += delta.content;
          if (hasRunawayRepetition(contentAccum)) {
            stoppedForLoop = true;
            break;
          }
          params.onDelta(delta.content);
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const existing = toolCallsByIndex.get(tc.index) ?? {
              id: tc.id || `call_${round}_${tc.index}`,
              name: '',
              argumentsStr: '',
            };
            if (tc.id) existing.id = tc.id;
            if (tc.function?.name) existing.name += tc.function.name;
            if (tc.function?.arguments) {
              existing.argumentsStr += tc.function.arguments;
            }
            toolCallsByIndex.set(tc.index, existing);
          }
        }
      }

      if (stoppedForLoop) {
        try {
          await reader.cancel();
        } catch {
          // Ignore cancel error
        }
        break;
      }
    }

    const requestedTools = stoppedForLoop
      ? []
      : Array.from(toolCallsByIndex.values()).filter((t) => t.name.length > 0);

    if (requestedTools.length === 0) {
      return {
        fullText: sanitizeRepetitiveOutput(contentAccum),
        sources: Array.from(collectedSources).slice(0, 8),
        model,
      };
    }

    // Clear any preliminary pre-tool text on the client before the final tool-grounded round streams
    if (contentAccum.trim().length > 0) {
      params.onResetDraft?.();
    }

    // Append assistant tool-call turn, run backend retrieval tools, and continue loop
    messages.push({
      role: 'assistant',
      content: contentAccum || null,
      tool_calls: requestedTools.map((t) => ({
        id: t.id,
        type: 'function',
        function: {
          name: t.name,
          arguments: t.argumentsStr || '{}',
        },
      })),
    });

    const needsCompanySnapshot = requestedTools.some(
      (tc) => tc.name !== 'search_past_conversations_and_memory'
    );
    if (needsCompanySnapshot && !cachedSnapshot) {
      cachedSnapshot = await params.getWorkspaceSnapshot();
    }

    for (const tc of requestedTools) {
      params.onToolStatus(TOOL_LABELS[tc.name] ?? 'Retrieving workspace data...');
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = tc.argumentsStr ? JSON.parse(tc.argumentsStr) : {};
      } catch {
        parsedArgs = {};
      }

      let toolResult: ToolExecutionOutput;
      if (tc.name === 'search_past_conversations_and_memory') {
        toolResult = params.searchMemory
          ? params.searchMemory(parsedArgs)
          : {
              data: {
                matchingConversations: [],
                matchingMemories: [],
                matchingProjects: [],
              },
              sources: ['Private Memory Index'],
            };
      } else {
        toolResult = executeCompanyTool(tc.name, parsedArgs, cachedSnapshot!);
      }

      for (const s of toolResult.sources) {
        collectedSources.add(s);
      }
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        name: tc.name,
        content: JSON.stringify(toolResult.data),
      });
    }
  }

  return {
    fullText: 'I checked your workspace data, but could not finalize the response. Please ask again.',
    sources: Array.from(collectedSources).slice(0, 8),
    model,
  };
}

export async function generateGroqTitle(
  userMessage: string,
  assistantReply: string
): Promise<string> {
  const fallback = userMessage.trim().slice(0, 48) || 'New Conversation';
  try {
    const { response } = await groqManager.fetchWithFailover({
      model: groqManager.getModelId(),
      stream: false,
      temperature: 0.2,
      reasoning_effort: 'low',
      max_completion_tokens: 128,
      messages: [
        {
          role: 'system',
          content:
            'Generate a concise 3 to 5 word conversation title in the same language as the user. Output ONLY the title, no quotes or punctuation.',
        },
        {
          role: 'user',
          content: `User: ${userMessage.slice(0, 300)}\nAssistant: ${assistantReply.slice(0, 300)}`,
        },
      ],
    });
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const title = (data.choices?.[0]?.message?.content ?? '')
      .replace(/["'`\n\r]/g, '')
      .trim()
      .slice(0, 80);
    return title || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Generates a compact, incremental conversation summary + durable user facts +
 * index keywords via GPT-OSS-20B for token-optimized memory retrieval.
 */
export async function generateGroqMemorySummary(
  existingSummary: string,
  recentTurnsText: string
): Promise<{
  summary: string;
  userFacts: string[];
  keywords: string[];
} | null> {
  try {
    const { response } = await groqManager.fetchWithFailover({
      model: groqManager.getModelId(),
      stream: false,
      temperature: 0.2,
      reasoning_effort: 'low',
      max_completion_tokens: 320,
      messages: [
        {
          role: 'system',
          content:
            'You condense conversation history into compact JSON memory for token optimization. Output ONLY valid JSON with keys: "summary" (string <= 400 chars capturing goals, decisions, project requirements), "userFacts" (array of up to 4 short durable user preferences/facts, empty if none), "keywords" (array of up to 8 concise lowercase topic keywords). No markdown fences.',
        },
        {
          role: 'user',
          content: `${existingSummary ? `Previous Summary: ${existingSummary.slice(0, 400)}\n\n` : ''}Recent Turns:\n${recentTurnsText.slice(0, 2200)}`,
        },
      ],
    });
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const raw = (data.choices?.[0]?.message?.content ?? '').trim();
    if (!raw) return null;

    const jsonMatch = raw.match(/\{[\s\S]*\}/);
    if (!jsonMatch) {
      return {
        summary: raw.slice(0, 450),
        userFacts: [],
        keywords: [],
      };
    }

    const parsed = JSON.parse(jsonMatch[0]) as {
      summary?: unknown;
      userFacts?: unknown;
      keywords?: unknown;
    };

    const summary =
      typeof parsed.summary === 'string' ? parsed.summary.trim().slice(0, 900) : '';
    const userFacts = Array.isArray(parsed.userFacts)
      ? parsed.userFacts
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().slice(0, 180))
          .filter(Boolean)
          .slice(0, 6)
      : [];
    const keywords = Array.isArray(parsed.keywords)
      ? parsed.keywords
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim().toLowerCase().slice(0, 36))
          .filter(Boolean)
          .slice(0, 10)
      : [];

    return summary ? { summary, userFacts, keywords } : null;
  } catch {
    return null;
  }
}

export async function transcribeWithGroqWhisper(params: {
  base64Audio: string;
  mimeType: string;
  languageHint?: string;
}): Promise<{ text: string; model: string } | null> {
  return groqManager.transcribeAudioFast(params);
}
