export const SHEETS_WORKSHEETS = [
  'Users',
  'Conversations',
  'Messages',
  'Memory',
  'Conversation Index',
  'Memory Index',
  'Projects',
  'Project Index',
] as const;

export type SheetWorksheetName = (typeof SHEETS_WORKSHEETS)[number];

const WORKSHEET_HEADERS: Record<SheetWorksheetName, string[]> = {
  Users: [
    'user_id',
    'display_name',
    'preferred_language',
    'response_style',
    'tone',
    'updated_at',
  ],
  Conversations: [
    'conversation_id',
    'user_id',
    'project_id',
    'title',
    'mode',
    'visibility',
    'message_count',
    'language',
    'created_at',
    'updated_at',
  ],
  Messages: [
    'message_id',
    'conversation_id',
    'user_id',
    'role',
    'content',
    'mode',
    'sources',
    'created_at',
  ],
  Memory: [
    'memory_id',
    'user_id',
    'conversation_id',
    'scope',
    'summary',
    'facts_json',
    'detected_language',
    'message_count_covered',
    'updated_at',
  ],
  'Conversation Index': [
    'conversation_id',
    'user_id',
    'project_id',
    'title',
    'language',
    'keywords',
    'summary_preview',
    'message_count',
    'last_message_at',
    'updated_at',
  ],
  'Memory Index': [
    'memory_id',
    'user_id',
    'conversation_id',
    'scope',
    'keywords',
    'detected_language',
    'summary_preview',
    'updated_at',
  ],
  Projects: [
    'project_id',
    'user_id',
    'name',
    'description',
    'instructions',
    'updated_at',
  ],
  'Project Index': [
    'project_id',
    'user_id',
    'name',
    'keywords',
    'conversation_count',
    'updated_at',
  ],
};

function quoteSheetRange(sheetName: SheetWorksheetName, cellRange: string): string {
  return `'${sheetName.replace(/'/g, "''")}'!${cellRange}`;
}

/**
 * Per-request Google Sheets OAuth credentials delegated from the signed-in user.
 * Token is kept strictly in memory and forwarded only over HTTPS to sheets.googleapis.com.
 */
export interface UserSheetsAuth {
  accessToken: string;
  spreadsheetId: string;
}

export interface SheetSyncUserInput {
  userId: string;
  displayName?: string;
  preferredLanguage: string;
  responseStyle: string;
  tone: string;
}

export interface SheetSyncConversationInput {
  conversationId: string;
  userId: string;
  projectId: string | null;
  title: string;
  mode: 'chat' | 'voice';
  visibility: 'private' | 'public';
  messageCount: number;
  language: string;
  keywords: string[];
  summaryPreview: string;
  createdAtIso?: string;
  lastMessageAtMs: number;
}

export interface SheetSyncMessageInput {
  messageId: string;
  conversationId: string;
  userId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: 'chat' | 'voice';
  sources: string[];
  createdAtIso?: string;
}

export interface SheetSyncMemoryInput {
  memoryId: string;
  userId: string;
  conversationId: string | null;
  scope: 'user' | 'conversation';
  summary: string;
  facts: string[];
  keywords: string[];
  detectedLanguage: string;
  messageCountCovered: number;
}

export interface SheetSyncProjectInput {
  projectId: string;
  userId: string;
  name: string;
  description: string;
  instructions: string;
  keywords: string[];
  conversationCount: number;
}

interface UserRowIndexMap {
  loadedAtMs: number;
  rowByKey: Map<string, number>;
}

/**
 * Dual-mode Google Sheets indexed storage engine:
 * 1. User-delegated Google Workspace OAuth (zero manual server secrets required!)
 * 2. Optional central Service Account JWT auth if server secrets are provided.
 * Organizes all data across 8 indexed worksheets with strict userId isolation.
 */
class GoogleSheetsStorageEngine {
  private initializedSpreadsheets = new Set<string>();
  private lastInitError: string | null = null;

  // Per-spreadsheet, per-worksheet row lookup cache: `${spreadsheetId}:${sheetName}` -> row map
  private rowLookupCache = new Map<string, UserRowIndexMap>();
  private readonly ROW_CACHE_TTL_MS = 60_000;

  public isServiceAccountConfigured(): boolean {
    return false;
  }

  public getSafeStatus(userSheetId?: string | null) {
    const userSheetConnected = Boolean(userSheetId && userSheetId.trim().length > 0);

    return {
      configured: userSheetConnected,
      oauthReady: true,
      userSheetConnected,
      mode: userSheetConnected
        ? ('google_sheets_and_firestore' as const)
        : ('firestore_indexed_ready_for_sheets' as const),
      worksheets: [...SHEETS_WORKSHEETS],
      initialized: userSheetConnected && !this.lastInitError,
      note: userSheetConnected
        ? 'Connected to your private 8-tab Google Sheets database + Firestore indexed memory.'
        : 'Google Sheets OAuth is enabled. Connect your Google Sheet in one click inside Settings to auto-create and sync all 8 indexed tabs.',
    };
  }

  private async resolveConnection(
    userAuth?: UserSheetsAuth | null
  ): Promise<{ spreadsheetId: string; token: string } | null> {
    if (userAuth?.accessToken && userAuth?.spreadsheetId) {
      return {
        spreadsheetId: userAuth.spreadsheetId,
        token: userAuth.accessToken,
      };
    }
    return null;
  }

  /**
   * Automatically creates a brand-new private Google Sheets spreadsheet with all 8
   * indexed tabs and headers, OR verifies & initializes an existing spreadsheetId.
   */
  public async createOrInitializeUserSpreadsheet(
    accessToken: string,
    existingSpreadsheetId?: string | null
  ): Promise<{
    spreadsheetId: string;
    spreadsheetUrl: string;
    created: boolean;
    worksheets: string[];
  }> {
    if (existingSpreadsheetId && /^[a-zA-Z0-9_-]{10,128}$/.test(existingSpreadsheetId)) {
      const ok = await this.ensureWorksheetsInitialized({
        accessToken,
        spreadsheetId: existingSpreadsheetId,
      });
      if (ok) {
        return {
          spreadsheetId: existingSpreadsheetId,
          spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${existingSpreadsheetId}/edit`,
          created: false,
          worksheets: [...SHEETS_WORKSHEETS],
        };
      }
    }

    // Create a brand-new spreadsheet pre-populated with all 8 named worksheets
    const createResp = await fetch(
      'https://sheets.googleapis.com/v4/spreadsheets',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          properties: {
            title: 'WorkFlow Studio — Smartest Agent Storage',
          },
          sheets: SHEETS_WORKSHEETS.map((title, index) => ({
            properties: {
              title,
              index,
              gridProperties: { frozenRowCount: 1 },
            },
          })),
        }),
      }
    );

    if (!createResp.ok) {
      const errText = await createResp.text().catch(() => '');
      let detail = errText.slice(0, 200);
      try {
        const parsed = JSON.parse(errText) as { error?: { message?: string } };
        if (parsed.error?.message) detail = parsed.error.message;
      } catch {
        // Keep raw snippet
      }
      throw new Error(
        `Unable to create Google Sheet (${createResp.status}): ${detail}`
      );
    }

    const createdJson = (await createResp.json()) as {
      spreadsheetId?: string;
      spreadsheetUrl?: string;
    };
    const spreadsheetId = createdJson.spreadsheetId ?? '';
    if (!spreadsheetId) {
      throw new Error('Google Sheets API returned no spreadsheetId.');
    }

    // Write row-1 headers for all 8 worksheets in a single batch call
    const headerResp = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}/values:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: SHEETS_WORKSHEETS.map((sheetName) => ({
            range: quoteSheetRange(sheetName, 'A1'),
            values: [WORKSHEET_HEADERS[sheetName]],
          })),
        }),
      }
    );

    if (!headerResp.ok) {
      const errText = await headerResp.text().catch(() => '');
      throw new Error(
        `Created Google Sheet, but failed to write headers (${headerResp.status}): ${errText.slice(0, 140)}`
      );
    }

    this.initializedSpreadsheets.add(spreadsheetId);
    this.lastInitError = null;

    return {
      spreadsheetId,
      spreadsheetUrl:
        createdJson.spreadsheetUrl ||
        `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      created: true,
      worksheets: [...SHEETS_WORKSHEETS],
    };
  }

  private async ensureWorksheetsInitialized(
    userAuth?: UserSheetsAuth | null
  ): Promise<{ spreadsheetId: string; token: string } | null> {
    const conn = await this.resolveConnection(userAuth);
    if (!conn) return null;

    if (this.initializedSpreadsheets.has(conn.spreadsheetId)) {
      return conn;
    }

    try {
      const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        conn.spreadsheetId
      )}?fields=sheets.properties.title`;
      const metaResp = await fetch(metaUrl, {
        headers: { Authorization: `Bearer ${conn.token}` },
      });
      if (!metaResp.ok) {
        const err = await metaResp.text().catch(() => '');
        throw new Error(
          `Spreadsheet metadata check failed (${metaResp.status}): ${err.slice(0, 140)}`
        );
      }

      const meta = (await metaResp.json()) as {
        sheets?: Array<{ properties?: { title?: string } }>;
      };
      const existingTitles = new Set(
        (meta.sheets ?? [])
          .map((s) => s.properties?.title)
          .filter((t): t is string => Boolean(t))
      );

      const missingSheets = SHEETS_WORKSHEETS.filter(
        (name) => !existingTitles.has(name)
      );

      if (missingSheets.length > 0) {
        const batchAddUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
          conn.spreadsheetId
        )}:batchUpdate`;
        const addResp = await fetch(batchAddUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${conn.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: missingSheets.map((title) => ({
              addSheet: { properties: { title } },
            })),
          }),
        });
        if (!addResp.ok) {
          const err = await addResp.text().catch(() => '');
          throw new Error(
            `Failed to add missing worksheets (${addResp.status}): ${err.slice(0, 140)}`
          );
        }
      }

      const headerBatchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        conn.spreadsheetId
      )}/values:batchUpdate`;
      const headerResp = await fetch(headerBatchUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: SHEETS_WORKSHEETS.map((sheetName) => ({
            range: quoteSheetRange(sheetName, 'A1'),
            values: [WORKSHEET_HEADERS[sheetName]],
          })),
        }),
      });
      if (!headerResp.ok) {
        const err = await headerResp.text().catch(() => '');
        throw new Error(
          `Failed to initialize worksheet headers (${headerResp.status}): ${err.slice(0, 140)}`
        );
      }

      this.initializedSpreadsheets.add(conn.spreadsheetId);
      this.lastInitError = null;
      return conn;
    } catch (err) {
      this.lastInitError = err instanceof Error ? err.message : String(err);
      console.warn(`[SmartestAgent/Sheets] ${this.lastInitError}`);
      return null;
    }
  }

  private async loadRowIndex(
    spreadsheetId: string,
    token: string,
    sheetName: SheetWorksheetName,
    ownerColIndex: number
  ): Promise<Map<string, number>> {
    const cacheKey = `${spreadsheetId}:${sheetName}`;
    const cached = this.rowLookupCache.get(cacheKey);
    if (cached && Date.now() - cached.loadedAtMs < this.ROW_CACHE_TTL_MS) {
      return cached.rowByKey;
    }

    const colRange =
      ownerColIndex === 0 ? 'A2:A' : ownerColIndex === 1 ? 'A2:B' : 'A2:C';
    const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values/${encodeURIComponent(quoteSheetRange(sheetName, colRange))}`;

    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
    });

    const rowByKey = new Map<string, number>();
    if (resp.ok) {
      const json = (await resp.json()) as { values?: string[][] };
      const rows = json.values ?? [];
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        const primaryId = (row[0] ?? '').trim();
        const ownerId = (row[ownerColIndex] ?? '').trim();
        if (primaryId && ownerId) {
          rowByKey.set(`${ownerId}:${primaryId}`, i + 2);
        }
      }
    }

    this.rowLookupCache.set(cacheKey, { loadedAtMs: Date.now(), rowByKey });
    if (this.rowLookupCache.size > 200) {
      const oldest = this.rowLookupCache.keys().next().value;
      if (oldest) this.rowLookupCache.delete(oldest);
    }
    return rowByKey;
  }

  private async upsertRow(
    sheetName: SheetWorksheetName,
    ownerId: string,
    primaryId: string,
    ownerColIndex: number,
    values: Array<string | number>,
    userAuth?: UserSheetsAuth | null
  ): Promise<boolean> {
    const conn = await this.ensureWorksheetsInitialized(userAuth);
    if (!conn) return false;

    const rowMap = await this.loadRowIndex(
      conn.spreadsheetId,
      conn.token,
      sheetName,
      ownerColIndex
    );
    const lookupKey = `${ownerId}:${primaryId}`;
    const existingRow = rowMap.get(lookupKey);

    if (existingRow) {
      const range = quoteSheetRange(sheetName, `A${existingRow}`);
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        conn.spreadsheetId
      )}/values/${encodeURIComponent(range)}?valueInputOption=RAW`;
      const resp = await fetch(url, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ values: [values] }),
      });
      return resp.ok;
    }

    const appendRange = quoteSheetRange(sheetName, 'A:A');
    const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      conn.spreadsheetId
    )}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;
    const resp = await fetch(appendUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${conn.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ values: [values] }),
    });

    if (resp.ok) {
      const json = (await resp.json()) as {
        updates?: { updatedRange?: string };
      };
      const match = json.updates?.updatedRange?.match(/![A-Z]+(\d+)/);
      if (match) {
        rowMap.set(lookupKey, Number(match[1]));
      }
      return true;
    }
    return false;
  }

  public async syncUserRecord(
    input: SheetSyncUserInput,
    userAuth?: UserSheetsAuth | null
  ): Promise<boolean> {
    if (!userAuth && !this.isServiceAccountConfigured()) return false;
    try {
      const nowIso = new Date().toISOString();
      return await this.upsertRow(
        'Users',
        input.userId,
        input.userId,
        0,
        [
          input.userId,
          (input.displayName ?? '').slice(0, 80),
          input.preferredLanguage,
          input.responseStyle,
          input.tone,
          nowIso,
        ],
        userAuth
      );
    } catch (err) {
      console.warn('[SmartestAgent/Sheets] syncUserRecord failed:', err);
      return false;
    }
  }

  public async syncConversationAndIndex(
    input: SheetSyncConversationInput,
    userAuth?: UserSheetsAuth | null
  ): Promise<boolean> {
    if (!userAuth && !this.isServiceAccountConfigured()) return false;
    try {
      const nowIso = new Date().toISOString();
      const createdAtIso = input.createdAtIso ?? nowIso;
      const lastMsgIso = new Date(
        input.lastMessageAtMs || Date.now()
      ).toISOString();

      const [convOk, idxOk] = await Promise.all([
        this.upsertRow(
          'Conversations',
          input.userId,
          input.conversationId,
          1,
          [
            input.conversationId,
            input.userId,
            input.projectId ?? '',
            input.title.slice(0, 120),
            input.mode,
            input.visibility,
            input.messageCount,
            input.language,
            createdAtIso,
            nowIso,
          ],
          userAuth
        ),
        this.upsertRow(
          'Conversation Index',
          input.userId,
          input.conversationId,
          1,
          [
            input.conversationId,
            input.userId,
            input.projectId ?? '',
            input.title.slice(0, 120),
            input.language,
            input.keywords.slice(0, 20).join(', '),
            input.summaryPreview.slice(0, 350),
            input.messageCount,
            lastMsgIso,
            nowIso,
          ],
          userAuth
        ),
      ]);
      return convOk && idxOk;
    } catch (err) {
      console.warn('[SmartestAgent/Sheets] syncConversationAndIndex failed:', err);
      return false;
    }
  }

  public async appendMessageRow(
    input: SheetSyncMessageInput,
    userAuth?: UserSheetsAuth | null
  ): Promise<boolean> {
    if (!userAuth && !this.isServiceAccountConfigured()) return false;
    try {
      const conn = await this.ensureWorksheetsInitialized(userAuth);
      if (!conn) return false;
      const createdAtIso = input.createdAtIso ?? new Date().toISOString();
      const appendRange = quoteSheetRange('Messages', 'A:A');
      const appendUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        conn.spreadsheetId
      )}/values/${encodeURIComponent(appendRange)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;

      const resp = await fetch(appendUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${conn.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          values: [
            [
              input.messageId,
              input.conversationId,
              input.userId,
              input.role,
              input.content.slice(0, 20000),
              input.mode,
              input.sources.slice(0, 8).join(' | '),
              createdAtIso,
            ],
          ],
        }),
      });
      return resp.ok;
    } catch (err) {
      console.warn('[SmartestAgent/Sheets] appendMessageRow failed:', err);
      return false;
    }
  }

  public async syncMemoryAndIndex(
    input: SheetSyncMemoryInput,
    userAuth?: UserSheetsAuth | null
  ): Promise<boolean> {
    if (!userAuth && !this.isServiceAccountConfigured()) return false;
    try {
      const nowIso = new Date().toISOString();
      const [memOk, idxOk] = await Promise.all([
        this.upsertRow(
          'Memory',
          input.userId,
          input.memoryId,
          1,
          [
            input.memoryId,
            input.userId,
            input.conversationId ?? '',
            input.scope,
            input.summary.slice(0, 1200),
            JSON.stringify(input.facts.slice(0, 12)),
            input.detectedLanguage,
            input.messageCountCovered,
            nowIso,
          ],
          userAuth
        ),
        this.upsertRow(
          'Memory Index',
          input.userId,
          input.memoryId,
          1,
          [
            input.memoryId,
            input.userId,
            input.conversationId ?? '',
            input.scope,
            input.keywords.slice(0, 20).join(', '),
            input.detectedLanguage,
            input.summary.slice(0, 280),
            nowIso,
          ],
          userAuth
        ),
      ]);
      return memOk && idxOk;
    } catch (err) {
      console.warn('[SmartestAgent/Sheets] syncMemoryAndIndex failed:', err);
      return false;
    }
  }

  public async syncProjectAndIndex(
    input: SheetSyncProjectInput,
    userAuth?: UserSheetsAuth | null
  ): Promise<boolean> {
    if (!userAuth && !this.isServiceAccountConfigured()) return false;
    try {
      const nowIso = new Date().toISOString();
      const [projOk, idxOk] = await Promise.all([
        this.upsertRow(
          'Projects',
          input.userId,
          input.projectId,
          1,
          [
            input.projectId,
            input.userId,
            input.name.slice(0, 80),
            input.description.slice(0, 300),
            input.instructions.slice(0, 1000),
            nowIso,
          ],
          userAuth
        ),
        this.upsertRow(
          'Project Index',
          input.userId,
          input.projectId,
          1,
          [
            input.projectId,
            input.userId,
            input.name.slice(0, 80),
            input.keywords.slice(0, 20).join(', '),
            input.conversationCount,
            nowIso,
          ],
          userAuth
        ),
      ]);
      return projOk && idxOk;
    } catch (err) {
      console.warn('[SmartestAgent/Sheets] syncProjectAndIndex failed:', err);
      return false;
    }
  }
}

export const googleSheetsStorage = new GoogleSheetsStorageEngine();
