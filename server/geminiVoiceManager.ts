import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import type { WebSocket } from 'ws';
import {
  buildSmartestAgentSystemPrompt,
  executeCompanyTool,
} from './companyRetrieval.ts';
import { verifyFirebaseIdToken, type VerifiedUser } from './firebaseAuth.ts';
import {
  fetchProjectInstructions,
  fetchUserAgentProfile,
  fetchUserWorkspaceSnapshot,
  verifyWorkspaceAccessBackend,
} from './firestoreRest.ts';
import { transcribeWithGroqWhisper } from './groqManager.ts';

interface GeminiVoiceSlot {
  id: string;
  envName: string;
  apiKey: string;
  client: GoogleGenAI;
  textClient: GoogleGenAI;
  cooldownUntilMs: number;
  invalid: boolean;
  lastError: string | null;
}

const VOICE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'get_dashboard_summary',
    description:
      'Get real-time company Dashboard totals: Business Profit (Paid), Pending Payment, Deals Finalized, Deals Not Final, and per-service breakdown.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        date_range: {
          type: Type.STRING,
          description: 'One of all, 30d, 7d, today. Default all.',
        },
        service: {
          type: Type.STRING,
          description:
            'Optional: all, Meta Ad Development, Website Development, Management Development.',
        },
      },
    },
  },
  {
    name: 'search_company_records',
    description:
      'Search indexed company records across Details, Website Development, Management Development, and Meta Ad Development by client name, phone, or topic.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Client name, phone, keyword, or project query.',
        },
        module: {
          type: Type.STRING,
          description: 'Optional: all, details, website, management, meta_ad.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'list_records_by_status',
    description:
      'List clients by status: pending_payment, not_final, final_paid, or overdue_schedule.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        status: {
          type: Type.STRING,
          description:
            'One of pending_payment, not_final, final_paid, overdue_schedule.',
        },
        module: {
          type: Type.STRING,
          description: 'Optional: all, details, website, management, meta_ad.',
        },
      },
      required: ['status'],
    },
  },
  {
    name: 'get_today_activity',
    description:
      'Summarize today IST activity: overdue schedules, upcoming clients, new deals added today, and profit collected today.',
  },
];

const SUPPORTED_VOICE_NAMES = new Set([
  'Zephyr',
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
]);

function cleanEnvValue(raw: string | undefined, varName: string): string {
  let val = (raw ?? '').trim();
  if (!val) return '';
  const prefix = `${varName}=`;
  if (val.startsWith(prefix)) {
    val = val.slice(prefix.length).trim();
  }
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

class GeminiVoiceManager {
  private slots: GeminiVoiceSlot[] = [];
  private loadedSignature = '';
  private resolvedModelCache: string | null = null;

  private buildEnvSignature(): string {
    return [
      process.env.GEMINI_API_KEY_1 ?? '',
      process.env.GEMINI_API_KEY_2 ?? '',
      process.env.GEMINI_VOICE_API_KEY_1 ?? '',
      process.env.GEMINI_VOICE_API_KEY_2 ?? '',
      process.env.GEMINI_API_KEY ?? '',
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

    // Dedicated Voice keys first (supports both GEMINI_API_KEY_1/2 and GEMINI_VOICE_API_KEY_1/2)
    const dedicated: Array<[string, string | undefined]> = [
      ['GEMINI_API_KEY_1', process.env.GEMINI_API_KEY_1],
      ['GEMINI_API_KEY_2', process.env.GEMINI_API_KEY_2],
      ['GEMINI_VOICE_API_KEY_1', process.env.GEMINI_VOICE_API_KEY_1],
      ['GEMINI_VOICE_API_KEY_2', process.env.GEMINI_VOICE_API_KEY_2],
    ];

    const seen = new Set<string>();
    for (const [envName, raw] of dedicated) {
      const key = cleanEnvValue(raw, envName);
      if (!key || key.startsWith('MY_') || seen.has(key)) continue;
      seen.add(key);
      this.slots.push(this.createSlot(envName, key));
    }

    // Append runtime GEMINI_API_KEY as fallback slot if distinct from dedicated voice keys
    const runtimeKey = cleanEnvValue(
      process.env.GEMINI_API_KEY,
      'GEMINI_API_KEY'
    );
    if (runtimeKey && !runtimeKey.startsWith('MY_') && !seen.has(runtimeKey)) {
      seen.add(runtimeKey);
      this.slots.push(this.createSlot('GEMINI_API_KEY', runtimeKey));
    }
  }

  private createSlot(envName: string, apiKey: string): GeminiVoiceSlot {
    // Live API (BidiGenerateContent) requires apiVersion: "v1beta"
    const client = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    const textClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    return {
      id: `gemini_voice_slot_${this.slots.length + 1}`,
      envName,
      apiKey,
      client,
      textClient,
      cooldownUntilMs: 0,
      invalid: false,
      lastError: null,
    };
  }

  public getPreferredModels(): string[] {
    if (this.resolvedModelCache) {
      return [this.resolvedModelCache];
    }
    const configured = cleanEnvValue(
      process.env.GEMINI_VOICE_MODEL,
      'GEMINI_VOICE_MODEL'
    );
    const candidates: string[] = [];
    // gemini-4-live is the supported native-audio Live API model in @google/genai 3.x
    if (configured && configured !== 'gemini-3.8-live') {
      candidates.push(configured);
    }
    if (!candidates.includes('gemini-4-live')) {
      candidates.push('gemini-4-live');
    }
    return candidates;
  }

  public getSafeStatus() {
    this.ensureLoaded();
    const now = Date.now();
    const healthyKeys = this.slots.filter(
      (s) => !s.invalid && s.cooldownUntilMs <= now
    ).length;
    return {
      provider: 'Gemini Live',
      preferredModel: this.resolvedModelCache || this.getPreferredModels()[0],
      configuredKeys: this.slots.length,
      healthyKeys,
      configuredKeyNames: this.slots.map((s) => s.envName),
      warning:
        this.slots.length === 0
          ? 'No Gemini Voice keys configured. Add GEMINI_API_KEY_1 and GEMINI_API_KEY_2 (or GEMINI_VOICE_API_KEY_1/2) in Settings > Secrets.'
          : healthyKeys === 0
            ? 'All configured Gemini Voice keys are currently cooling down or rejected.'
            : null,
    };
  }

  public getOrderedSlots(): GeminiVoiceSlot[] {
    this.ensureLoaded();
    const now = Date.now();
    const ready = this.slots.filter(
      (s) => !s.invalid && s.cooldownUntilMs <= now
    );
    if (ready.length > 0) return ready;
    return this.slots
      .filter((s) => !s.invalid)
      .sort((a, b) => a.cooldownUntilMs - b.cooldownUntilMs);
  }

  public markSlotQuotaCooldown(slot: GeminiVoiceSlot, reason: string): void {
    slot.cooldownUntilMs = Date.now() + 45_000;
    slot.lastError = reason.slice(0, 200);
    console.warn(
      `[SmartestAgent/Voice] ${slot.envName} entering 45s cooldown: ${slot.lastError}`
    );
  }

  public markSlotInvalid(slot: GeminiVoiceSlot, reason: string): void {
    slot.invalid = true;
    slot.lastError = reason.slice(0, 200);
    console.error(
      `[SmartestAgent/Voice] ${slot.envName} marked invalid: ${slot.lastError}`
    );
  }

  public markModelWorking(model: string): void {
    this.resolvedModelCache = model;
  }
}

export const geminiVoiceManager = new GeminiVoiceManager();

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState === ws.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function isQuotaOrRateLimitText(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit')
  );
}

function isModelUnavailableText(msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    lower.includes('404') ||
    lower.includes('not found') ||
    lower.includes('not supported') ||
    lower.includes('unsupported model') ||
    lower.includes('invalid model') ||
    lower.includes('1008')
  );
}

interface LiveSessionHandle {
  sendRealtimeInput: (input: {
    audio?: { data: string; mimeType: string };
    text?: string;
  }) => void;
  sendToolResponse: (resp: {
    functionResponses: Array<{
      id?: string;
      name: string;
      response: Record<string, unknown>;
    }>;
  }) => void;
  close: () => void;
}

/**
 * Handles a real-time browser WebSocket voice session bridged server-side to
 * Gemini Live native-audio API with Firebase auth verification, custom instructions,
 * company tool execution, and dual-key failover.
 */
export function handleVoiceWebSocketConnection(clientWs: WebSocket): void {
  let verifiedUser: VerifiedUser | null = null;
  let liveSession: LiveSessionHandle | null = null;
  let closing = false;
  let connectedOnce = false;

  const authTimeout = setTimeout(() => {
    if (!verifiedUser && !closing) {
      sendJson(clientWs, {
        type: 'error',
        message: 'Voice authentication timed out. Please reconnect.',
      });
      clientWs.close(4001, 'Auth timeout');
    }
  }, 10_000);

  const cleanup = () => {
    closing = true;
    clearTimeout(authTimeout);
    if (liveSession) {
      try {
        liveSession.close();
      } catch {
        // Ignore close errors
      }
      liveSession = null;
    }
  };

  async function openGeminiLiveSession(params: {
    user: VerifiedUser;
    languageOverride?: string;
    voiceOverride?: string;
    projectId?: string | null;
  }) {
    const slots = geminiVoiceManager.getOrderedSlots();
    if (slots.length === 0) {
      sendJson(clientWs, {
        type: 'error',
        message:
          'Gemini Voice API keys are not configured. Set GEMINI_API_KEY_1 and GEMINI_API_KEY_2 (or GEMINI_VOICE_API_KEY_1/2) in Settings > Secrets.',
      });
      clientWs.close(4003, 'Voice keys unavailable');
      return;
    }

    let profile = {
      customPrompt: '',
      preferredLanguage: 'auto',
      responseStyle: 'balanced',
      tone: 'professional',
      voiceName: 'Zephyr',
      autoSaveVoiceTranscript: true,
      googleSheetId: null as string | null,
    };
    let projectInstructions = '';
    try {
      const [fetchedProfile, fetchedProj] = await Promise.all([
        fetchUserAgentProfile(params.user.uid, params.user.idToken),
        fetchProjectInstructions(
          params.user.uid,
          params.user.idToken,
          params.projectId
        ),
      ]);
      profile = fetchedProfile;
      projectInstructions = fetchedProj;
    } catch (profileErr) {
      console.warn(
        '[SmartestAgent/Voice] Using default profile due to fetch warning:',
        profileErr instanceof Error ? profileErr.message : String(profileErr)
      );
    }

    const effectiveProfile = {
      ...profile,
      preferredLanguage:
        params.languageOverride && params.languageOverride !== 'profile'
          ? params.languageOverride
          : profile.preferredLanguage,
      voiceName:
        params.voiceOverride && SUPPORTED_VOICE_NAMES.has(params.voiceOverride)
          ? params.voiceOverride
          : SUPPORTED_VOICE_NAMES.has(profile.voiceName)
            ? profile.voiceName
            : 'Zephyr',
    };

    const systemInstruction = buildSmartestAgentSystemPrompt(
      effectiveProfile,
      projectInstructions,
      'voice'
    );

    const modelsToTry = geminiVoiceManager.getPreferredModels();
    let lastError = 'Unable to start Gemini Voice session.';

    for (const slot of slots) {
      for (const model of modelsToTry) {
        if (closing) return;
        try {
          const session = await connectSingleLiveAttempt({
            slot,
            model,
            voiceName: effectiveProfile.voiceName,
            systemInstruction,
            user: params.user,
          });

          liveSession = session;
          connectedOnce = true;
          geminiVoiceManager.markModelWorking(model);
          console.log(
            `[SmartestAgent/Voice] Connected via ${slot.envName} using model ${model} (voice=${effectiveProfile.voiceName}, lang=${effectiveProfile.preferredLanguage})`
          );
          sendJson(clientWs, {
            type: 'ready',
            model,
            voiceName: effectiveProfile.voiceName,
            language: effectiveProfile.preferredLanguage,
          });
          return;
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          lastError = msg;

          if (isModelUnavailableText(msg)) {
            // Try next supported native-audio model with same key
            continue;
          }
          if (isQuotaOrRateLimitText(msg)) {
            geminiVoiceManager.markSlotQuotaCooldown(slot, msg);
            // Fail over to next Gemini Voice key
            break;
          }
          if (
            msg.toLowerCase().includes('api_key_invalid') ||
            msg.toLowerCase().includes('401') ||
            msg.toLowerCase().includes('403')
          ) {
            geminiVoiceManager.markSlotInvalid(slot, msg);
            break;
          }
          // For transient network errors, try next key slot
          geminiVoiceManager.markSlotQuotaCooldown(slot, msg);
          break;
        }
      }
    }

    sendJson(clientWs, {
      type: 'error',
      message: lastError,
    });
    clientWs.close(1011, 'Live connection failed');
  }

  function connectSingleLiveAttempt(opts: {
    slot: GeminiVoiceSlot;
    model: string;
    voiceName: string;
    systemInstruction: string;
    user: VerifiedUser;
  }): Promise<LiveSessionHandle> {
    return new Promise((resolve, reject) => {
      let settled = false;
      let handle: LiveSessionHandle | null = null;
      let setupWaitTimer: ReturnType<typeof setTimeout> | null = null;

      const clearSetupTimer = () => {
        if (setupWaitTimer) {
          clearTimeout(setupWaitTimer);
          setupWaitTimer = null;
        }
      };

      opts.slot.client.live
        .connect({
          model: opts.model,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: opts.voiceName },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: VOICE_TOOL_DECLARATIONS }],
            systemInstruction: opts.systemInstruction,
          },
          callbacks: {
            onopen: () => {
              // Wait for setupComplete in onmessage before declaring session ready
            },
            onmessage: (message: LiveServerMessage) => {
              if (!settled && handle) {
                settled = true;
                clearSetupTimer();
                resolve(handle);
              }
              const content = message.serverContent;
              if (content?.interrupted) {
                sendJson(clientWs, { type: 'interrupted' });
              }
              if (content?.inputTranscription?.text) {
                sendJson(clientWs, {
                  type: 'input_transcript',
                  text: content.inputTranscription.text,
                });
              }
              if (content?.outputTranscription?.text) {
                sendJson(clientWs, {
                  type: 'output_transcript',
                  text: content.outputTranscription.text,
                });
              }
              if (content?.turnComplete) {
                sendJson(clientWs, { type: 'turn_complete' });
              }
              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendJson(clientWs, {
                    type: 'audio',
                    data: part.inlineData.data,
                  });
                }
              }

              const calls = message.toolCall?.functionCalls ?? [];
              if (calls.length > 0 && handle) {
                const activeHandle = handle;
                void (async () => {
                  try {
                    sendJson(clientWs, {
                      type: 'tool_status',
                      label: 'Checking your workspace data...',
                    });
                    const snapshot = await fetchUserWorkspaceSnapshot(
                      opts.user.uid,
                      opts.user.idToken
                    );
                    const responses = calls.map((call) => {
                      const args =
                        call.args && typeof call.args === 'object'
                          ? (call.args as Record<string, unknown>)
                          : {};
                      const result = executeCompanyTool(
                        call.name ?? '',
                        args,
                        snapshot
                      );
                      return {
                        id: call.id,
                        name: call.name ?? '',
                        response: { result: result.data },
                      };
                    });
                    if (closing || liveSession !== activeHandle) return;
                    activeHandle.sendToolResponse({
                      functionResponses: responses,
                    });
                  } catch (toolErr) {
                    if (closing || liveSession !== activeHandle) return;
                    const msg =
                      toolErr instanceof Error
                        ? toolErr.message
                        : 'Workspace lookup failed';
                    activeHandle.sendToolResponse({
                      functionResponses: calls.map((call) => ({
                        id: call.id,
                        name: call.name ?? '',
                        response: { error: msg },
                      })),
                    });
                  }
                })();
              }
            },
            onerror: (errEvent: unknown) => {
              const reason =
                errEvent &&
                typeof errEvent === 'object' &&
                'message' in errEvent &&
                typeof (errEvent as { message: unknown }).message === 'string'
                  ? (errEvent as { message: string }).message
                  : 'Gemini Live stream error';
              if (!settled) {
                settled = true;
                clearSetupTimer();
                reject(new Error(reason));
              } else if (!closing) {
                if (isQuotaOrRateLimitText(reason)) {
                  geminiVoiceManager.markSlotQuotaCooldown(opts.slot, reason);
                }
                sendJson(clientWs, { type: 'error', message: reason });
              }
            },
            onclose: (closeEvent: unknown) => {
              const code =
                closeEvent &&
                typeof closeEvent === 'object' &&
                'code' in closeEvent
                  ? Number((closeEvent as { code: unknown }).code)
                  : 1000;
              const reason =
                closeEvent &&
                typeof closeEvent === 'object' &&
                'reason' in closeEvent &&
                typeof (closeEvent as { reason: unknown }).reason === 'string'
                  ? (closeEvent as { reason: string }).reason
                  : '';
              if (!settled) {
                settled = true;
                clearSetupTimer();
                reject(
                  new Error(
                    `Live session rejected (${code}): ${reason || 'model or key unavailable'}`
                  )
                );
              } else if (!closing && connectedOnce) {
                if (isQuotaOrRateLimitText(reason) || code === 1011) {
                  geminiVoiceManager.markSlotQuotaCooldown(
                    opts.slot,
                    reason || `Close ${code}`
                  );
                }
                if (code !== 1000 && code !== 1001 && reason) {
                  sendJson(clientWs, {
                    type: 'error',
                    message: reason,
                  });
                } else {
                  sendJson(clientWs, {
                    type: 'closed',
                    reason:
                      reason ||
                      'Voice session ended. Click Start Voice Conversation to reconnect.',
                  });
                }
              }
            },
          },
        })
        .then((session) => {
          handle = session as unknown as LiveSessionHandle;
          // Wait up to 3500ms for setupComplete before resolving if connection remains open
          setupWaitTimer = setTimeout(() => {
            if (!settled && handle && !closing) {
              settled = true;
              resolve(handle);
            }
          }, 3500);
        })
        .catch((err) => {
          if (!settled) {
            settled = true;
            clearSetupTimer();
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
    });
  }

  clientWs.on('message', (rawData) => {
    if (closing) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(rawData.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    const msgType = typeof parsed.type === 'string' ? parsed.type : '';

    if (msgType === 'auth') {
      if (verifiedUser) return;
      const token = typeof parsed.token === 'string' ? parsed.token : '';
      const languageOverride =
        typeof parsed.language === 'string' ? parsed.language : undefined;
      const voiceOverride =
        typeof parsed.voiceName === 'string' ? parsed.voiceName : undefined;
      const projectId =
        typeof parsed.projectId === 'string' ? parsed.projectId : null;

      void (async () => {
        try {
          const user = await verifyFirebaseIdToken(token);
          await verifyWorkspaceAccessBackend(
            user.uid,
            user.email,
            user.idToken,
            true
          );
          verifiedUser = user;
          clearTimeout(authTimeout);
          sendJson(clientWs, { type: 'connecting' });
          await openGeminiLiveSession({
            user,
            languageOverride,
            voiceOverride,
            projectId,
          });
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Authentication failed.';
          sendJson(clientWs, { type: 'error', message });
          clientWs.close(4001, 'Unauthorized');
        }
      })();
      return;
    }

    if (!verifiedUser || !liveSession) return;

    if (msgType === 'audio' && typeof parsed.data === 'string') {
      try {
        liveSession.sendRealtimeInput({
          audio: {
            data: parsed.data,
            mimeType: 'audio/pcm;rate=16000',
          },
        });
      } catch {
        // Ignore transient write errors on closing socket
      }
      return;
    }

    if (msgType === 'text' && typeof parsed.text === 'string') {
      const trimmed = parsed.text.trim().slice(0, 1000);
      if (trimmed) {
        try {
          liveSession.sendRealtimeInput({ text: trimmed });
        } catch {
          // Ignore
        }
      }
      return;
    }

    if (msgType === 'end') {
      cleanup();
      clientWs.close(1000, 'Ended by user');
    }
  });

  clientWs.on('close', cleanup);
  clientWs.on('error', cleanup);
}

function normalizeAudioMimeType(rawMimeType: string): string {
  const base = rawMimeType.split(';')[0]?.trim().toLowerCase() ?? '';
  switch (base) {
    case 'audio/webm':
    case 'video/webm':
      return 'audio/webm';
    case 'audio/mp4':
    case 'audio/m4a':
    case 'audio/x-m4a':
      return 'audio/mp4';
    case 'audio/ogg':
    case 'application/ogg':
      return 'audio/ogg';
    case 'audio/wav':
    case 'audio/x-wav':
    case 'audio/wave':
      return 'audio/wav';
    case 'audio/mpeg':
    case 'audio/mp3':
      return 'audio/mp3';
    default:
      return 'audio/webm';
  }
}

let resolvedTranscribeModelCache: string | null = null;

export async function transcribeAudioWithGemini(params: {
  base64Audio: string;
  mimeType: string;
  languageHint?: string;
}): Promise<{ text: string; model: string }> {
  // Fast path: Groq Whisper transcribes speech in ~200-350ms when a native Groq key is available
  const whisperResult = await transcribeWithGroqWhisper(params).catch(() => null);
  if (whisperResult && whisperResult.text) {
    return whisperResult;
  }

  const slots = geminiVoiceManager.getOrderedSlots();
  if (slots.length === 0) {
    if (whisperResult) return whisperResult;
    throw new Error(
      'Voice transcription keys are not configured. Set GEMINI_API_KEY in Settings > Secrets.'
    );
  }

  const cleanMime = normalizeAudioMimeType(params.mimeType);
  const langInstruction =
    params.languageHint === 'hi-IN'
      ? 'Hindi or Hinglish'
      : params.languageHint === 'en-US'
        ? 'English'
        : 'Hinglish, Hindi, or English';

  const promptText = `Transcribe this ${langInstruction} audio verbatim. Return ONLY the spoken words (empty string if silent).`;

  const defaultModels = [
    'gemini-3.5-transcribe',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
  ];
  const candidateModels = resolvedTranscribeModelCache
    ? [
        resolvedTranscribeModelCache,
        ...defaultModels.filter((m) => m !== resolvedTranscribeModelCache),
      ]
    : defaultModels;
  let lastError = 'Could not transcribe audio.';

  for (const slot of slots) {
    for (const model of candidateModels) {
      try {
        const config =
          model === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : model === 'gemini-3.1-flash-lite'
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } }
              : undefined;

        const response = await slot.textClient.models.generateContent({
          model,
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: params.base64Audio,
                },
              },
              { text: promptText },
            ],
          },
          ...(config ? { config } : {}),
        });

        let text = (response.text ?? '').trim();
        if (
          (text.startsWith('"') && text.endsWith('"')) ||
          (text.startsWith("'") && text.endsWith("'"))
        ) {
          text = text.slice(1, -1).trim();
        }
        resolvedTranscribeModelCache = model;
        return { text, model };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        if (isModelUnavailableText(msg)) {
          if (resolvedTranscribeModelCache === model) {
            resolvedTranscribeModelCache = null;
          }
          continue;
        }
        if (isQuotaOrRateLimitText(msg)) {
          geminiVoiceManager.markSlotQuotaCooldown(slot, msg);
          break;
        }
        if (
          msg.toLowerCase().includes('api_key_invalid') ||
          msg.toLowerCase().includes('401') ||
          msg.toLowerCase().includes('403')
        ) {
          geminiVoiceManager.markSlotInvalid(slot, msg);
          break;
        }
      }
    }
  }

  throw new Error(lastError);
}

export async function synthesizeSpeechWithGemini(params: {
  text: string;
  voiceName?: string;
}): Promise<{ audioBase64: string; audioMimeType: string; model: string } | null> {
  const cleanText = params.text
    .replace(/[*_`#>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1200);
  if (!cleanText) return null;

  const slots = geminiVoiceManager.getOrderedSlots();
  if (slots.length === 0) return null;

  const effectiveVoice =
    params.voiceName && SUPPORTED_VOICE_NAMES.has(params.voiceName)
      ? params.voiceName
      : 'Zephyr';

  for (const slot of slots) {
    try {
      const response = await slot.client.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [{ parts: [{ text: cleanText }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: effectiveVoice },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        if (part.inlineData?.data) {
          return {
            audioBase64: part.inlineData.data,
            audioMimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
            model: 'gemini-3.8-flash-lite-tts',
          };
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isQuotaOrRateLimitText(msg)) {
        geminiVoiceManager.markSlotQuotaCooldown(slot, msg);
        continue;
      }
      if (
        msg.toLowerCase().includes('api_key_invalid') ||
        msg.toLowerCase().includes('401') ||
        msg.toLowerCase().includes('403')
      ) {
        geminiVoiceManager.markSlotInvalid(slot, msg);
        continue;
      }
    }
  }

  return null;
}

export async function runHttpVoiceTurn(params: {
  user: VerifiedUser;
  base64Audio: string;
  mimeType: string;
  languageOverride?: string;
  voiceOverride?: string;
  projectId?: string | null;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  generateReply: (opts: {
    systemPrompt: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    userMessage: string;
  }) => Promise<string>;
}): Promise<{
  userText: string;
  replyText: string;
  audioBase64: string | null;
  audioMimeType: string | null;
  model: string;
}> {
  const langHint =
    params.languageOverride === 'hi'
      ? 'hi-IN'
      : params.languageOverride === 'en'
        ? 'en-US'
        : 'en-IN';

  const transcription = await transcribeAudioWithGemini({
    base64Audio: params.base64Audio,
    mimeType: params.mimeType,
    languageHint: langHint,
  });

  const userText = transcription.text.trim();
  if (!userText) {
    return {
      userText: '',
      replyText: '',
      audioBase64: null,
      audioMimeType: null,
      model: transcription.model,
    };
  }

  let profile = {
    customPrompt: '',
    preferredLanguage: 'auto',
    responseStyle: 'concise',
    tone: 'friendly',
    voiceName: 'Zephyr',
    autoSaveVoiceTranscript: true,
    googleSheetId: null as string | null,
  };
  let projectInstructions = '';
  try {
    const [fetchedProfile, fetchedProj] = await Promise.all([
      fetchUserAgentProfile(params.user.uid, params.user.idToken),
      fetchProjectInstructions(
        params.user.uid,
        params.user.idToken,
        params.projectId
      ),
    ]);
    profile = fetchedProfile;
    projectInstructions = fetchedProj;
  } catch {
    // Use default voice profile
  }

  const effectiveVoice =
    params.voiceOverride && SUPPORTED_VOICE_NAMES.has(params.voiceOverride)
      ? params.voiceOverride
      : SUPPORTED_VOICE_NAMES.has(profile.voiceName)
        ? profile.voiceName
        : 'Zephyr';

  const effectiveProfile = {
    ...profile,
    preferredLanguage:
      params.languageOverride && params.languageOverride !== 'profile'
        ? params.languageOverride
        : profile.preferredLanguage,
    voiceName: effectiveVoice,
  };

  const systemPrompt = `${buildSmartestAgentSystemPrompt(
    effectiveProfile,
    projectInstructions,
    'voice'
  )}\nKeep your spoken reply natural, concise (2-4 sentences unless more detail is asked), and free of markdown symbols so it sounds clean when read aloud.`;

  const safeHistory = (params.history ?? []).slice(-10);
  let replyText = '';
  try {
    replyText = (
      await params.generateReply({
        systemPrompt,
        history: safeHistory,
        userMessage: userText,
      })
    ).trim();
  } catch {
    // Fallback to Gemini text generation if Groq keys are not configured in serverless env
    const slots = geminiVoiceManager.getOrderedSlots();
    if (slots.length === 0) {
      throw new Error('AI voice reply engine is not configured.');
    }
    const transcriptContext = safeHistory
      .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
      .join('\n');
    const resp = await slots[0].textClient.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: transcriptContext
        ? `${transcriptContext}\nUser: ${userText}`
        : userText,
      config: {
        systemInstruction: systemPrompt,
      },
    });
    replyText = (resp.text ?? '').trim();
  }

  if (!replyText) {
    replyText = 'Sorry, I did not catch that clearly. Please speak again.';
  }

  const tts = await synthesizeSpeechWithGemini({
    text: replyText,
    voiceName: effectiveVoice,
  });

  return {
    userText,
    replyText,
    audioBase64: tts?.audioBase64 ?? null,
    audioMimeType: tts?.audioMimeType ?? null,
    model: tts?.model ?? 'gemini-3.8-flash-lite-tts',
  };
}
