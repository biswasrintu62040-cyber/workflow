import express, { type Express, type Request, type Response } from 'express';
import { buildSmartestAgentSystemPrompt } from './companyRetrieval.ts';
import { requireFirebaseAuth } from './firebaseAuth.ts';
import {
  fetchConversationRecentMessages,
  fetchProjectInstructions,
  fetchUserAgentProfile,
  fetchUserConversationsList,
  fetchUserMemoryAndIndexes,
  fetchUserWorkspaceSnapshot,
  invalidateUserMemoryCache,
  invalidateUserWorkspaceCache,
} from './firestoreRest.ts';
import {
  geminiVoiceManager,
  runHttpVoiceTurn,
  transcribeAudioWithGemini,
} from './geminiVoiceManager.ts';
import {
  googleSheetsStorage,
  type UserSheetsAuth,
} from './googleSheetsStorage.ts';
import {
  generateGroqMemorySummary,
  generateGroqTitle,
  groqManager,
  streamGroqChat,
} from './groqManager.ts';
import {
  buildOptimizedChatContext,
  executeMemorySearchTool,
  extractKeywords,
  resolveStickyLanguage,
  updateIndexesAndMaybeSummarize,
} from './memoryAndLanguage.ts';

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function extractGoogleSheetsAccessToken(req: Request): string | null {
  const raw = req.headers['x-google-sheets-token'];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length >= 20 ? trimmed : null;
}

function buildUserSheetsAuth(
  req: Request,
  spreadsheetId: string | null | undefined
): UserSheetsAuth | null {
  const accessToken = extractGoogleSheetsAccessToken(req);
  if (!accessToken || !spreadsheetId || !SAFE_ID_RE.test(spreadsheetId)) {
    return null;
  }
  return { accessToken, spreadsheetId };
}

export function createApiApp(): Express {
  const app = express();
  app.disable('x-powered-by');

  // Dedicated voice-to-text transcription endpoint (supports up to 8mb base64 audio clips)
  app.post(
    '/api/agent/transcribe',
    express.json({ limit: '8mb' }),
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const audioBase64 =
        typeof req.body?.audioBase64 === 'string'
          ? req.body.audioBase64.trim()
          : '';
      const mimeType =
        typeof req.body?.mimeType === 'string'
          ? req.body.mimeType.trim()
          : 'audio/webm';
      const languageHint =
        typeof req.body?.language === 'string'
          ? req.body.language.trim()
          : 'en-IN';

      if (!audioBase64 || audioBase64.length < 16) {
        res.status(400).json({ error: 'Recorded audio payload is empty.' });
        return;
      }

      try {
        const result = await transcribeAudioWithGemini({
          base64Audio: audioBase64,
          mimeType,
          languageHint,
        });
        res.json({ ok: true, text: result.text, model: result.model });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Unable to transcribe recorded audio.',
        });
      }
    }
  );

  // Serverless-compatible Voice Conversation Turn endpoint (works on Vercel without WebSockets)
  app.post(
    '/api/agent/voice/turn',
    express.json({ limit: '8mb' }),
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      const audioBase64 =
        typeof req.body?.audioBase64 === 'string'
          ? req.body.audioBase64.trim()
          : '';
      const mimeType =
        typeof req.body?.mimeType === 'string'
          ? req.body.mimeType.trim()
          : 'audio/webm';
      const languageOverride =
        typeof req.body?.language === 'string'
          ? req.body.language.trim()
          : undefined;
      const voiceOverride =
        typeof req.body?.voiceName === 'string'
          ? req.body.voiceName.trim()
          : undefined;
      const projectId =
        typeof req.body?.projectId === 'string' &&
        SAFE_ID_RE.test(req.body.projectId)
          ? req.body.projectId
          : null;

      const rawHistory = Array.isArray(req.body?.history)
        ? req.body.history
        : [];
      const history: Array<{ role: 'user' | 'assistant'; content: string }> = [];
      for (const item of rawHistory.slice(-12)) {
        if (
          item &&
          typeof item === 'object' &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.content === 'string' &&
          item.content.trim()
        ) {
          history.push({
            role: item.role,
            content: item.content.slice(0, 1500),
          });
        }
      }

      if (!audioBase64 || audioBase64.length < 16) {
        res.status(400).json({ error: 'Recorded voice clip is empty.' });
        return;
      }

      try {
        const result = await runHttpVoiceTurn({
          user,
          base64Audio: audioBase64,
          mimeType,
          languageOverride,
          voiceOverride,
          projectId,
          history,
          generateReply: async ({ systemPrompt, history: h, userMessage }) => {
            const memorySnapshot = await fetchUserMemoryAndIndexes(
              user.uid,
              user.idToken
            ).catch(() => ({
              fetchedAtMs: Date.now(),
              projects: [],
              conversationIndexes: [],
              memories: [],
            }));
            const chatRes = await streamGroqChat({
              systemPrompt,
              history: h,
              userMessage,
              getWorkspaceSnapshot: () =>
                fetchUserWorkspaceSnapshot(user.uid, user.idToken),
              searchMemory: (args) =>
                executeMemorySearchTool(args, memorySnapshot, null),
              onToolStatus: () => undefined,
              onDelta: () => undefined,
              onResetDraft: () => undefined,
            });
            return chatRes.fullText;
          },
        });
        res.json({ ok: true, ...result });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Unable to complete voice turn.',
        });
      }
    }
  );

  app.use(express.json({ limit: '512kb' }));

  // Authenticated status check — NEVER returns API key values or credentials
  app.get(
    '/api/agent/health',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      let userSheetId: string | null = null;
      try {
        const profile = await fetchUserAgentProfile(user.uid, user.idToken);
        userSheetId = profile.googleSheetId;
      } catch {
        // Non-fatal
      }
      res.json({
        ok: true,
        textEngine: groqManager.getSafeStatus(),
        voiceEngine: geminiVoiceManager.getSafeStatus(),
        storageEngine: googleSheetsStorage.getSafeStatus(userSheetId),
      });
    }
  );

  // Invalidate per-user workspace + memory caches after client updates/re-indexing
  app.post(
    '/api/agent/index/refresh',
    requireFirebaseAuth,
    (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      invalidateUserWorkspaceCache(user.uid);
      invalidateUserMemoryCache(user.uid);
      res.json({ ok: true, refreshedAtMs: Date.now() });
    }
  );

  // One-click Google Sheets 8-tab database creation / verification via user OAuth token
  app.post(
    '/api/agent/sheets/bootstrap',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      const accessToken = extractGoogleSheetsAccessToken(req);
      if (!accessToken) {
        res.status(401).json({
          error:
            'Google Sheets permission is required. Sign in with Google Sheets access to connect.',
        });
        return;
      }

      try {
        const profile = await fetchUserAgentProfile(user.uid, user.idToken);
        const requestedSheetId =
          typeof req.body?.spreadsheetId === 'string' &&
          SAFE_ID_RE.test(req.body.spreadsheetId)
            ? req.body.spreadsheetId
            : profile.googleSheetId;

        const result = await googleSheetsStorage.createOrInitializeUserSpreadsheet(
          accessToken,
          requestedSheetId
        );

        const sheetsAuth: UserSheetsAuth = {
          accessToken,
          spreadsheetId: result.spreadsheetId,
        };

        await googleSheetsStorage.syncUserRecord(
          {
            userId: user.uid,
            displayName: user.name ?? '',
            preferredLanguage: profile.preferredLanguage,
            responseStyle: profile.responseStyle,
            tone: profile.tone,
          },
          sheetsAuth
        );

        res.json({
          ok: true,
          ...result,
        });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to initialize Google Sheets storage.',
        });
      }
    }
  );

  // Batch-syncs all existing private conversations, projects, memories, and indexes into the user's 8-tab Google Sheet
  app.post(
    '/api/agent/sheets/sync-all',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      const accessToken = extractGoogleSheetsAccessToken(req);
      if (!accessToken) {
        res.status(401).json({
          error:
            'Google Sheets permission is required. Sign in with Google Sheets access first.',
        });
        return;
      }

      try {
        const [profile, memorySnapshot, conversations] = await Promise.all([
          fetchUserAgentProfile(user.uid, user.idToken),
          fetchUserMemoryAndIndexes(user.uid, user.idToken, true),
          fetchUserConversationsList(user.uid, user.idToken, 100),
        ]);

        const targetSheetId =
          typeof req.body?.spreadsheetId === 'string' &&
          SAFE_ID_RE.test(req.body.spreadsheetId)
            ? req.body.spreadsheetId
            : profile.googleSheetId;

        const initRes = await googleSheetsStorage.createOrInitializeUserSpreadsheet(
          accessToken,
          targetSheetId
        );
        const sheetsAuth: UserSheetsAuth = {
          accessToken,
          spreadsheetId: initRes.spreadsheetId,
        };

        await googleSheetsStorage.syncUserRecord(
          {
            userId: user.uid,
            displayName: user.name ?? '',
            preferredLanguage: profile.preferredLanguage,
            responseStyle: profile.responseStyle,
            tone: profile.tone,
          },
          sheetsAuth
        );

        let projectsSynced = 0;
        for (const p of memorySnapshot.projects) {
          const convCount = conversations.filter((c) => c.projectId === p.id).length;
          const ok = await googleSheetsStorage.syncProjectAndIndex(
            {
              projectId: p.id,
              userId: user.uid,
              name: p.name,
              description: p.description,
              instructions: p.instructions,
              keywords: extractKeywords(
                `${p.name} ${p.description} ${p.instructions}`,
                14
              ),
              conversationCount: convCount,
            },
            sheetsAuth
          );
          if (ok) projectsSynced += 1;
        }

        const convIndexMap = new Map(
          memorySnapshot.conversationIndexes.map((ci) => [ci.conversationId, ci])
        );
        let conversationsSynced = 0;
        for (const conv of conversations) {
          const idx = convIndexMap.get(conv.id);
          const ok = await googleSheetsStorage.syncConversationAndIndex(
            {
              conversationId: conv.id,
              userId: user.uid,
              projectId: conv.projectId,
              title: conv.title,
              mode: conv.mode,
              visibility: conv.visibility,
              messageCount: conv.messageCount,
              language: idx?.language ?? profile.preferredLanguage ?? 'auto',
              keywords:
                idx?.keywords && idx.keywords.length > 0
                  ? idx.keywords
                  : extractKeywords(`${conv.title} ${conv.lastMessagePreview}`, 12),
              summaryPreview: idx?.summaryPreview || conv.lastMessagePreview,
              createdAtIso: new Date(conv.createdAtMs).toISOString(),
              lastMessageAtMs: conv.updatedAtMs,
            },
            sheetsAuth
          );
          if (ok) conversationsSynced += 1;
        }

        let memoriesSynced = 0;
        for (const mem of memorySnapshot.memories) {
          const ok = await googleSheetsStorage.syncMemoryAndIndex(
            {
              memoryId: mem.id,
              userId: user.uid,
              conversationId: mem.conversationId,
              scope: mem.scope,
              summary: mem.summary,
              facts: mem.facts,
              keywords: mem.keywords,
              detectedLanguage: mem.detectedLanguage,
              messageCountCovered: mem.messageCountCovered,
            },
            sheetsAuth
          );
          if (ok) memoriesSynced += 1;
        }

        res.json({
          ok: true,
          spreadsheetId: initRes.spreadsheetId,
          spreadsheetUrl: initRes.spreadsheetUrl,
          created: initRes.created,
          synced: {
            projects: projectsSynced,
            conversations: conversationsSynced,
            memories: memoriesSynced,
          },
        });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Failed to sync Smartest Agent data to Google Sheets.',
        });
      }
    }
  );

  // Authenticated background sync endpoint for profile, projects, and conversation metadata
  app.post(
    '/api/agent/sync',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      const kind = typeof req.body?.kind === 'string' ? req.body.kind : '';

      try {
        const profile = await fetchUserAgentProfile(user.uid, user.idToken);
        const sheetsAuth = buildUserSheetsAuth(req, profile.googleSheetId);

        if (kind === 'profile') {
          const synced = await googleSheetsStorage.syncUserRecord(
            {
              userId: user.uid,
              displayName: user.name ?? '',
              preferredLanguage: profile.preferredLanguage,
              responseStyle: profile.responseStyle,
              tone: profile.tone,
            },
            sheetsAuth
          );
          res.json({ ok: true, sheetsSynced: synced });
          return;
        }

        if (kind === 'project') {
          const projectId =
            typeof req.body?.projectId === 'string' && SAFE_ID_RE.test(req.body.projectId)
              ? req.body.projectId
              : '';
          const name =
            typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 80) : '';
          if (!projectId || !name) {
            res.status(400).json({ error: 'Valid projectId and name are required.' });
            return;
          }
          const description =
            typeof req.body?.description === 'string'
              ? req.body.description.trim().slice(0, 300)
              : '';
          const instructions =
            typeof req.body?.instructions === 'string'
              ? req.body.instructions.trim().slice(0, 1000)
              : '';
          const conversationCount =
            typeof req.body?.conversationCount === 'number'
              ? Math.max(0, Math.round(req.body.conversationCount))
              : 0;

          invalidateUserMemoryCache(user.uid);
          const synced = await googleSheetsStorage.syncProjectAndIndex(
            {
              projectId,
              userId: user.uid,
              name,
              description,
              instructions,
              keywords: extractKeywords(`${name} ${description} ${instructions}`, 14),
              conversationCount,
            },
            sheetsAuth
          );
          res.json({ ok: true, sheetsSynced: synced });
          return;
        }

        if (kind === 'conversation_meta') {
          const conversationId =
            typeof req.body?.conversationId === 'string' &&
            SAFE_ID_RE.test(req.body.conversationId)
              ? req.body.conversationId
              : '';
          if (!conversationId) {
            res.status(400).json({ error: 'Valid conversationId is required.' });
            return;
          }
          invalidateUserMemoryCache(user.uid);
          const title =
            typeof req.body?.title === 'string'
              ? req.body.title.trim().slice(0, 120)
              : 'Conversation';
          const projectId =
            typeof req.body?.projectId === 'string' && SAFE_ID_RE.test(req.body.projectId)
              ? req.body.projectId
              : null;
          const messageCount =
            typeof req.body?.messageCount === 'number'
              ? Math.max(0, Math.round(req.body.messageCount))
              : 0;
          const synced = await googleSheetsStorage.syncConversationAndIndex(
            {
              conversationId,
              userId: user.uid,
              projectId,
              title,
              mode: req.body?.mode === 'voice' ? 'voice' : 'chat',
              visibility: req.body?.visibility === 'public' ? 'public' : 'private',
              messageCount,
              language: typeof req.body?.language === 'string' ? req.body.language : 'auto',
              keywords: extractKeywords(title, 10),
              summaryPreview:
                typeof req.body?.preview === 'string'
                  ? req.body.preview.slice(0, 320)
                  : '',
              lastMessageAtMs: Date.now(),
            },
            sheetsAuth
          );
          res.json({ ok: true, sheetsSynced: synced });
          return;
        }

        res.status(400).json({ error: 'Unsupported sync kind.' });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Sync failed.',
        });
      }
    }
  );

  // Automatic conversation title generation via Groq GPT-OSS-20B
  app.post(
    '/api/agent/title',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const userMessage =
        typeof req.body?.userMessage === 'string'
          ? req.body.userMessage.trim().slice(0, 600)
          : '';
      const assistantReply =
        typeof req.body?.assistantReply === 'string'
          ? req.body.assistantReply.trim().slice(0, 600)
          : '';
      if (!userMessage) {
        res.status(400).json({ error: 'userMessage is required.' });
        return;
      }
      const title = await generateGroqTitle(userMessage, assistantReply);
      res.json({ title });
    }
  );

  // Streaming text chat endpoint — EXCLUSIVELY Groq openai/gpt-oss-20b
  app.post(
    '/api/agent/chat',
    requireFirebaseAuth,
    async (req: Request, res: Response) => {
      const user = req.verifiedUser!;
      const rawMessage =
        typeof req.body?.message === 'string' ? req.body.message.trim() : '';
      if (!rawMessage || rawMessage.length > 6000) {
        res.status(400).json({
          error: 'Message must be between 1 and 6000 characters.',
        });
        return;
      }

      const conversationId =
        typeof req.body?.conversationId === 'string' &&
        SAFE_ID_RE.test(req.body.conversationId)
          ? req.body.conversationId
          : null;
      const conversationTitle =
        typeof req.body?.conversationTitle === 'string'
          ? req.body.conversationTitle.trim().slice(0, 120)
          : '';

      const rawHistory = Array.isArray(req.body?.history)
        ? req.body.history
        : [];
      const sanitizedHistory: Array<{
        role: 'user' | 'assistant';
        content: string;
      }> = [];
      for (const item of rawHistory.slice(-40)) {
        if (
          item &&
          typeof item === 'object' &&
          (item.role === 'user' || item.role === 'assistant') &&
          typeof item.content === 'string' &&
          item.content.trim()
        ) {
          sanitizedHistory.push({
            role: item.role,
            content: item.content.slice(0, 4000),
          });
        }
      }

      const projectId =
        typeof req.body?.projectId === 'string' && SAFE_ID_RE.test(req.body.projectId)
          ? req.body.projectId
          : null;

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const abortController = new AbortController();
      req.on('close', () => {
        if (!res.writableEnded) {
          abortController.abort();
        }
      });

      const writeEvent = (event: string, data: Record<string, unknown>) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      try {
        const [profile, directProjectInstructions, memorySnapshot] =
          await Promise.all([
            fetchUserAgentProfile(user.uid, user.idToken),
            fetchProjectInstructions(user.uid, user.idToken, projectId),
            fetchUserMemoryAndIndexes(user.uid, user.idToken),
          ]);

        const sheetsAuth = buildUserSheetsAuth(req, profile.googleSheetId);

        let fullHistory = sanitizedHistory;
        if (fullHistory.length === 0 && conversationId) {
          const serverMsgs = await fetchConversationRecentMessages(
            user.uid,
            user.idToken,
            conversationId,
            16
          );
          if (serverMsgs.length > 0) {
            const trimmed =
              serverMsgs[serverMsgs.length - 1]?.role === 'user' &&
              serverMsgs[serverMsgs.length - 1]?.content.trim() === rawMessage
                ? serverMsgs.slice(0, -1)
                : serverMsgs;
            fullHistory = trimmed.map((m) => ({
              role: m.role,
              content: m.content,
            }));
          }
        }

        const existingConvIndex = conversationId
          ? memorySnapshot.conversationIndexes.find(
              (c) => c.conversationId === conversationId
            ) ?? null
          : null;
        const existingConvMemory = conversationId
          ? memorySnapshot.memories.find(
              (m) =>
                m.scope === 'conversation' && m.conversationId === conversationId
            ) ?? null
          : null;
        const existingUserMemory =
          memorySnapshot.memories.find((m) => m.scope === 'user') ?? null;

        const langResolution = resolveStickyLanguage({
          currentMessage: rawMessage,
          history: fullHistory,
          storedConversationLang: existingConvIndex?.language ?? null,
          profilePreferredLang: profile.preferredLanguage,
          userMemoryLang: existingUserMemory?.detectedLanguage ?? null,
        });

        const optimized = buildOptimizedChatContext({
          conversationId,
          currentMessage: rawMessage,
          fullHistory,
          memorySnapshot,
          activeProjectId: projectId,
        });

        const effectiveProjectContext =
          directProjectInstructions || optimized.matchedProjectContext;

        const systemPrompt = buildSmartestAgentSystemPrompt(
          profile,
          effectiveProjectContext,
          'chat',
          {
            languageDirective: langResolution.directive,
            conversationSummary: optimized.activeConversationSummary,
            retrievedMemoryContext: optimized.retrievedMemoryBlock,
          }
        );

        writeEvent('meta', {
          provider: groqManager.getPrimaryProviderLabel(),
          model: groqManager.getModelId(),
          detectedLanguage: langResolution.effectiveLanguage,
        });

        const result = await streamGroqChat({
          systemPrompt,
          history: optimized.recentHistory,
          userMessage: rawMessage,
          getWorkspaceSnapshot: () =>
            fetchUserWorkspaceSnapshot(user.uid, user.idToken),
          searchMemory: (args) =>
            executeMemorySearchTool(args, memorySnapshot, conversationId),
          onToolStatus: (label) => writeEvent('tool', { label }),
          onDelta: (text) => writeEvent('delta', { text }),
          onResetDraft: () => writeEvent('reset', {}),
          signal: abortController.signal,
        });

        writeEvent('done', {
          text: result.fullText,
          sources: result.sources,
          model: result.model,
          detectedLanguage: langResolution.effectiveLanguage,
          optimization: optimized.metrics,
        });

        // On serverless platforms like Vercel, await background memory sync briefly before closing response
        if (conversationId && result.fullText.trim()) {
          const syncPromise = updateIndexesAndMaybeSummarize({
            uid: user.uid,
            idToken: user.idToken,
            conversationId,
            title:
              conversationTitle ||
              existingConvIndex?.title ||
              rawMessage.slice(0, 60),
            projectId,
            mode: 'chat',
            detectedLanguage: langResolution.effectiveLanguage,
            userMessage: rawMessage,
            assistantReply: result.fullText,
            recentHistory: optimized.recentHistory,
            existingConvIndex,
            existingConvMemory,
            existingUserMemory,
            sheetsAuth,
            summarizeWithModel: generateGroqMemorySummary,
          }).catch((err) => {
            console.warn(
              '[SmartestAgent/Memory] Background index update warning:',
              err instanceof Error ? err.message : String(err)
            );
          });

          if (process.env.VERCEL) {
            await Promise.race([
              syncPromise,
              new Promise((resolve) => setTimeout(resolve, 4000)),
            ]);
          }
        }

        res.end();
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to complete chat response.';
        writeEvent('error', { message });
        res.end();
      }
    }
  );

  return app;
}
