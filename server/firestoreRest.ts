import { getFirebaseAppletConfig } from './firebaseAuth.ts';

export interface FirestoreClientDoc {
  id: string;
  ownerId: string;
  name: string;
  bio: string;
  phone: string;
  scheduledAt: string;
  keywords: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface FirestoreWorkClientDoc {
  id: string;
  ownerId: string;
  name: string;
  phone: string;
  gmail: string;
  bio: string;
  price: number;
  dealFinal: boolean;
  paymentPending: boolean;
  dealFinalizedAtMs: number | null;
  adDurationDays?: number;
  adEndsAtMs?: number | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface FirestoreCompanyIndexDoc {
  id: string;
  ownerId: string;
  sourceId: string;
  sourceType: 'details' | 'website' | 'management' | 'meta_ad';
  title: string;
  searchableText: string;
  statusLabel: string;
  amount: number;
  phone: string;
  timestampMs: number;
  updatedAtMs: number;
}

export interface FirestoreAgentProfileDoc {
  customPrompt: string;
  preferredLanguage: string;
  responseStyle: string;
  tone: string;
  voiceName: string;
  autoSaveVoiceTranscript: boolean;
  googleSheetId: string | null;
}

export interface UserWorkspaceSnapshot {
  fetchedAtMs: number;
  detailsClients: FirestoreClientDoc[];
  websiteClients: FirestoreWorkClientDoc[];
  managementClients: FirestoreWorkClientDoc[];
  metaAdClients: FirestoreWorkClientDoc[];
  companyIndex: FirestoreCompanyIndexDoc[];
}

export const DEFAULT_AGENT_PROFILE: FirestoreAgentProfileDoc = {
  customPrompt: '',
  preferredLanguage: 'auto',
  responseStyle: 'balanced',
  tone: 'professional',
  voiceName: 'Zephyr',
  autoSaveVoiceTranscript: true,
  googleSheetId: null,
};

interface FsValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  timestampValue?: string;
  nullValue?: null;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
}

interface FsDocument {
  name?: string;
  fields?: Record<string, FsValue>;
}

function decodeFsValue(val: FsValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return val.stringValue ?? '';
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) {
    const ms = val.timestampValue ? Date.parse(val.timestampValue) : NaN;
    return Number.isFinite(ms) ? ms : 0;
  }
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue?.values ?? []).map((item) => decodeFsValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue?.fields ?? {};
    for (const [k, v] of Object.entries(fields)) {
      out[k] = decodeFsValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeFsDocument(doc: FsDocument): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const segments = doc.name.split('/');
    out.id = segments[segments.length - 1] ?? '';
  }
  const fields = doc.fields ?? {};
  for (const [k, v] of Object.entries(fields)) {
    out[k] = decodeFsValue(v);
  }
  return out;
}

function getFirestoreBaseUrl(): string {
  const { projectId, firestoreDatabaseId } = getFirebaseAppletConfig();
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents`;
}

/**
 * Runs an owner-filtered collection query via Firestore REST API using the
 * caller's own verified Firebase ID token so firestore.rules enforces ownership.
 */
async function runOwnerCollectionQuery(
  uid: string,
  idToken: string,
  collectionId: string,
  limitCount = 300
): Promise<Record<string, unknown>[]> {
  const url = `${getFirestoreBaseUrl()}/users/${encodeURIComponent(uid)}:runQuery`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerId' },
            op: 'EQUAL',
            value: { stringValue: uid },
          },
        },
        limit: limitCount,
      },
    }),
  });

  if (!resp.ok) {
    if (resp.status === 404) return [];
    const errText = await resp.text().catch(() => '');
    throw new Error(
      `Firestore query failed (${resp.status}) on ${collectionId}: ${errText.slice(0, 180)}`
    );
  }

  const rows = (await resp.json()) as Array<{ document?: FsDocument }>;
  const docs: Record<string, unknown>[] = [];
  for (const row of rows) {
    if (row.document) {
      docs.push(decodeFsDocument(row.document));
    }
  }
  return docs;
}

export async function fetchUserAgentProfile(
  uid: string,
  idToken: string
): Promise<FirestoreAgentProfileDoc> {
  const url = `${getFirestoreBaseUrl()}/users/${encodeURIComponent(uid)}/agentProfile/settings`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });

  if (resp.status === 404 || !resp.ok) {
    return { ...DEFAULT_AGENT_PROFILE };
  }

  const doc = (await resp.json()) as FsDocument;
  const decoded = decodeFsDocument(doc);

  return {
    customPrompt:
      typeof decoded.customPrompt === 'string'
        ? decoded.customPrompt.slice(0, 2000)
        : '',
    preferredLanguage:
      typeof decoded.preferredLanguage === 'string'
        ? decoded.preferredLanguage
        : 'auto',
    responseStyle:
      typeof decoded.responseStyle === 'string'
        ? decoded.responseStyle
        : 'balanced',
    tone: typeof decoded.tone === 'string' ? decoded.tone : 'professional',
    voiceName:
      typeof decoded.voiceName === 'string' && decoded.voiceName.trim()
        ? decoded.voiceName.trim()
        : 'Zephyr',
    autoSaveVoiceTranscript:
      typeof decoded.autoSaveVoiceTranscript === 'boolean'
        ? decoded.autoSaveVoiceTranscript
        : true,
    googleSheetId:
      typeof decoded.googleSheetId === 'string' &&
      /^[a-zA-Z0-9_-]{10,128}$/.test(decoded.googleSheetId)
        ? decoded.googleSheetId
        : null,
  };
}

export async function fetchProjectInstructions(
  uid: string,
  idToken: string,
  projectId: string | null | undefined
): Promise<string> {
  if (!projectId || !/^[a-zA-Z0-9_-]{1,128}$/.test(projectId)) return '';
  const url = `${getFirestoreBaseUrl()}/users/${encodeURIComponent(
    uid
  )}/agentProjects/${encodeURIComponent(projectId)}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!resp.ok) return '';
  const doc = (await resp.json()) as FsDocument;
  const decoded = decodeFsDocument(doc);
  const name = typeof decoded.name === 'string' ? decoded.name : '';
  const instructions =
    typeof decoded.instructions === 'string' ? decoded.instructions : '';
  if (!name && !instructions) return '';
  return `Project "${name}": ${instructions}`.trim();
}

function mapWorkDoc(
  raw: Record<string, unknown>,
  uid: string
): FirestoreWorkClientDoc {
  const dealFinal = Boolean(raw.dealFinal);
  const paymentPending = dealFinal ? Boolean(raw.paymentPending) : false;
  const createdAtMs = typeof raw.createdAt === 'number' ? raw.createdAt : Date.now();
  const updatedAtMs = typeof raw.updatedAt === 'number' ? raw.updatedAt : createdAtMs;
  const dealFinalizedAtMs =
    dealFinal && typeof raw.dealFinalizedAt === 'number'
      ? raw.dealFinalizedAt
      : dealFinal
        ? updatedAtMs
        : null;
  const parsedAdEnd =
    typeof raw.adEndsAt === 'string' ? Date.parse(raw.adEndsAt) : NaN;

  return {
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? uid),
    name: String(raw.name ?? ''),
    phone: String(raw.phone ?? ''),
    gmail: String(raw.gmail ?? ''),
    bio: String(raw.bio ?? ''),
    price: typeof raw.price === 'number' && Number.isFinite(raw.price) ? raw.price : 0,
    dealFinal,
    paymentPending,
    dealFinalizedAtMs,
    ...(typeof raw.adDurationDays === 'number'
      ? { adDurationDays: raw.adDurationDays }
      : {}),
    ...(Number.isFinite(parsedAdEnd) ? { adEndsAtMs: parsedAdEnd } : {}),
    createdAtMs,
    updatedAtMs,
  };
}

// Per-user short-lived TTL cache (strictly keyed by verified UID — never shared across users)
const CACHE_TTL_MS = 20_000;
const workspaceCache = new Map<string, UserWorkspaceSnapshot>();

export function invalidateUserWorkspaceCache(uid: string): void {
  workspaceCache.delete(uid);
}

export async function fetchUserWorkspaceSnapshot(
  uid: string,
  idToken: string,
  forceRefresh = false
): Promise<UserWorkspaceSnapshot> {
  const cached = workspaceCache.get(uid);
  const now = Date.now();
  if (!forceRefresh && cached && now - cached.fetchedAtMs < CACHE_TTL_MS) {
    return cached;
  }

  const [detailsRaw, webRaw, mgmtRaw, metaRaw, indexRaw] = await Promise.all([
    runOwnerCollectionQuery(uid, idToken, 'clients', 300),
    runOwnerCollectionQuery(uid, idToken, 'websiteClients', 300),
    runOwnerCollectionQuery(uid, idToken, 'managementClients', 300),
    runOwnerCollectionQuery(uid, idToken, 'metaAdClients', 300),
    runOwnerCollectionQuery(uid, idToken, 'companyIndex', 500).catch(() => []),
  ]);

  const detailsClients: FirestoreClientDoc[] = detailsRaw.map((raw) => ({
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? uid),
    name: String(raw.name ?? ''),
    bio: String(raw.bio ?? ''),
    phone: String(raw.phone ?? ''),
    scheduledAt: String(raw.scheduledAt ?? ''),
    keywords: Array.isArray(raw.keywords) ? raw.keywords.map(String) : [],
    createdAtMs: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAtMs: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }));

  const websiteClients = webRaw.map((raw) => mapWorkDoc(raw, uid));
  const managementClients = mgmtRaw.map((raw) => mapWorkDoc(raw, uid));
  const metaAdClients = metaRaw.map((raw) => mapWorkDoc(raw, uid));

  const companyIndex: FirestoreCompanyIndexDoc[] = indexRaw.map((raw) => ({
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? uid),
    sourceId: String(raw.sourceId ?? ''),
    sourceType: (['details', 'website', 'management', 'meta_ad'].includes(
      String(raw.sourceType)
    )
      ? String(raw.sourceType)
      : 'details') as FirestoreCompanyIndexDoc['sourceType'],
    title: String(raw.title ?? ''),
    searchableText: String(raw.searchableText ?? ''),
    statusLabel: String(raw.statusLabel ?? ''),
    amount: typeof raw.amount === 'number' ? raw.amount : 0,
    phone: String(raw.phone ?? ''),
    timestampMs: typeof raw.timestampMs === 'number' ? raw.timestampMs : now,
    updatedAtMs: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }));

  const snapshot: UserWorkspaceSnapshot = {
    fetchedAtMs: now,
    detailsClients,
    websiteClients,
    managementClients,
    metaAdClients,
    companyIndex,
  };

  workspaceCache.set(uid, snapshot);
  // Keep memory bounded
  if (workspaceCache.size > 100) {
    const oldestKey = workspaceCache.keys().next().value;
    if (oldestKey) workspaceCache.delete(oldestKey);
  }

  return snapshot;
}

// ==========================================
// Indexed Private Memory, Conversation Index & Projects (Owner-Scoped)
// ==========================================

export interface FirestoreAgentMemoryDoc {
  id: string;
  ownerId: string;
  conversationId: string | null;
  scope: 'user' | 'conversation';
  summary: string;
  facts: string[];
  keywords: string[];
  detectedLanguage: string;
  messageCountCovered: number;
  updatedAtMs: number;
}

export interface FirestoreConversationIndexDoc {
  id: string;
  ownerId: string;
  conversationId: string;
  title: string;
  projectId: string | null;
  language: string;
  keywords: string[];
  summaryPreview: string;
  messageCount: number;
  lastMessageAtMs: number;
  updatedAtMs: number;
}

export interface FirestoreAgentProjectDoc {
  id: string;
  ownerId: string;
  name: string;
  description: string;
  instructions: string;
  updatedAtMs: number;
}

export interface FirestoreAgentMessageDoc {
  id: string;
  ownerId: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  mode: 'chat' | 'voice';
  createdAtMs: number;
}

export interface UserAgentMemorySnapshot {
  fetchedAtMs: number;
  memories: FirestoreAgentMemoryDoc[];
  conversationIndexes: FirestoreConversationIndexDoc[];
  projects: FirestoreAgentProjectDoc[];
}

const MEMORY_CACHE_TTL_MS = 30_000;
const memoryCache = new Map<string, UserAgentMemorySnapshot>();

export function invalidateUserMemoryCache(uid: string): void {
  memoryCache.delete(uid);
}

function encodeFsValue(value: unknown): FsValue {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'string') return { stringValue: value };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => encodeFsValue(item)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeFsValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function getDocumentResourcePath(relativeDocPath: string): string {
  const { projectId, firestoreDatabaseId } = getFirebaseAppletConfig();
  return `projects/${projectId}/databases/${firestoreDatabaseId}/documents/${relativeDocPath}`;
}

/**
 * Commits a single owner-scoped document write via Firestore REST :commit with
 * server-side REQUEST_TIME for updatedAt so hardened firestore.rules pass cleanly.
 */
async function commitOwnerDocumentWithServerTime(
  idToken: string,
  relativeDocPath: string,
  fieldsObj: Record<string, unknown>,
  serverTimeFields: string[] = ['updatedAt']
): Promise<boolean> {
  const { projectId, firestoreDatabaseId } = getFirebaseAppletConfig();
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents:commit`;

  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(fieldsObj)) {
    if (v !== undefined) fields[k] = encodeFsValue(v);
  }

  const resp = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: getDocumentResourcePath(relativeDocPath),
            fields,
          },
          updateTransforms: serverTimeFields.map((fieldPath) => ({
            fieldPath,
            setToServerValue: 'REQUEST_TIME',
          })),
        },
      ],
    }),
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    console.warn(
      `[SmartestAgent/Firestore] Commit failed (${resp.status}) on ${relativeDocPath}: ${errText.slice(0, 180)}`
    );
    return false;
  }
  return true;
}

export async function fetchUserMemoryAndIndexes(
  uid: string,
  idToken: string,
  forceRefresh = false
): Promise<UserAgentMemorySnapshot> {
  const cached = memoryCache.get(uid);
  const now = Date.now();
  if (!forceRefresh && cached && now - cached.fetchedAtMs < MEMORY_CACHE_TTL_MS) {
    return cached;
  }

  const [memRaw, convIdxRaw, projRaw] = await Promise.all([
    runOwnerCollectionQuery(uid, idToken, 'agentMemory', 120).catch(() => []),
    runOwnerCollectionQuery(uid, idToken, 'agentConversationIndex', 150).catch(
      () => []
    ),
    runOwnerCollectionQuery(uid, idToken, 'agentProjects', 100).catch(() => []),
  ]);

  const memories: FirestoreAgentMemoryDoc[] = memRaw.map((raw) => ({
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? uid),
    conversationId:
      typeof raw.conversationId === 'string' && raw.conversationId
        ? raw.conversationId
        : null,
    scope: raw.scope === 'user' ? 'user' : 'conversation',
    summary: String(raw.summary ?? ''),
    facts: Array.isArray(raw.facts) ? raw.facts.map(String) : [],
    keywords: Array.isArray(raw.keywords) ? raw.keywords.map(String) : [],
    detectedLanguage: String(raw.detectedLanguage ?? 'auto'),
    messageCountCovered:
      typeof raw.messageCountCovered === 'number' ? raw.messageCountCovered : 0,
    updatedAtMs: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }));

  const conversationIndexes: FirestoreConversationIndexDoc[] = convIdxRaw.map(
    (raw) => ({
      id: String(raw.id ?? ''),
      ownerId: String(raw.ownerId ?? uid),
      conversationId: String(raw.conversationId ?? raw.id ?? ''),
      title: String(raw.title ?? 'Conversation'),
      projectId:
        typeof raw.projectId === 'string' && raw.projectId
          ? raw.projectId
          : null,
      language: String(raw.language ?? 'auto'),
      keywords: Array.isArray(raw.keywords) ? raw.keywords.map(String) : [],
      summaryPreview: String(raw.summaryPreview ?? ''),
      messageCount: typeof raw.messageCount === 'number' ? raw.messageCount : 0,
      lastMessageAtMs:
        typeof raw.lastMessageAtMs === 'number' ? raw.lastMessageAtMs : now,
      updatedAtMs: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
    })
  );

  const projects: FirestoreAgentProjectDoc[] = projRaw.map((raw) => ({
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? uid),
    name: String(raw.name ?? ''),
    description: String(raw.description ?? ''),
    instructions: String(raw.instructions ?? ''),
    updatedAtMs: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }));

  const snapshot: UserAgentMemorySnapshot = {
    fetchedAtMs: now,
    memories,
    conversationIndexes,
    projects,
  };

  memoryCache.set(uid, snapshot);
  if (memoryCache.size > 100) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }

  return snapshot;
}

export async function fetchConversationRecentMessages(
  uid: string,
  idToken: string,
  conversationId: string,
  maxCount = 24
): Promise<FirestoreAgentMessageDoc[]> {
  if (!conversationId || !/^[a-zA-Z0-9_-]{1,128}$/.test(conversationId)) {
    return [];
  }

  const url = `${getFirestoreBaseUrl()}/users/${encodeURIComponent(
    uid
  )}/agentConversations/${encodeURIComponent(conversationId)}:runQuery`;

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'messages' }],
        where: {
          compositeFilter: {
            op: 'AND',
            filters: [
              {
                fieldFilter: {
                  field: { fieldPath: 'ownerId' },
                  op: 'EQUAL',
                  value: { stringValue: uid },
                },
              },
              {
                fieldFilter: {
                  field: { fieldPath: 'conversationId' },
                  op: 'EQUAL',
                  value: { stringValue: conversationId },
                },
              },
            ],
          },
        },
        limit: Math.min(200, Math.max(1, maxCount)),
      },
    }),
  });

  if (!resp.ok) return [];

  const rows = (await resp.json()) as Array<{ document?: FsDocument }>;
  const docs: FirestoreAgentMessageDoc[] = [];
  for (const row of rows) {
    if (!row.document) continue;
    const d = decodeFsDocument(row.document);
    docs.push({
      id: String(d.id ?? ''),
      ownerId: String(d.ownerId ?? uid),
      conversationId: String(d.conversationId ?? conversationId),
      role: d.role === 'assistant' ? 'assistant' : 'user',
      content: String(d.content ?? ''),
      mode: d.mode === 'voice' ? 'voice' : 'chat',
      createdAtMs: typeof d.createdAt === 'number' ? d.createdAt : 0,
    });
  }

  docs.sort((a, b) => a.createdAtMs - b.createdAtMs);
  return docs;
}

const VALID_LANGS = new Set([
  'auto',
  'en',
  'hi',
  'hinglish',
  'bn',
  'mr',
  'ta',
  'te',
  'gu',
]);

export async function upsertAgentMemoryDoc(
  uid: string,
  idToken: string,
  memoryId: string,
  payload: {
    conversationId: string | null;
    scope: 'user' | 'conversation';
    summary: string;
    facts: string[];
    keywords: string[];
    detectedLanguage: string;
    messageCountCovered: number;
  }
): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(memoryId)) return false;
  const safeLang = VALID_LANGS.has(payload.detectedLanguage)
    ? payload.detectedLanguage
    : 'auto';
  const ok = await commitOwnerDocumentWithServerTime(
    idToken,
    `users/${uid}/agentMemory/${memoryId}`,
    {
      ownerId: uid,
      conversationId:
        payload.conversationId &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(payload.conversationId)
          ? payload.conversationId
          : null,
      scope: payload.scope,
      summary: payload.summary.trim().slice(0, 1200),
      facts: payload.facts
        .map((f) => f.trim().slice(0, 220))
        .filter(Boolean)
        .slice(0, 12),
      keywords: payload.keywords
        .map((k) => k.trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20),
      detectedLanguage: safeLang,
      messageCountCovered: Math.min(
        5000,
        Math.max(0, Math.round(payload.messageCountCovered))
      ),
    }
  );
  if (ok) invalidateUserMemoryCache(uid);
  return ok;
}

export async function upsertConversationIndexDoc(
  uid: string,
  idToken: string,
  conversationId: string,
  payload: {
    title: string;
    projectId: string | null;
    language: string;
    keywords: string[];
    summaryPreview: string;
    messageCount: number;
    lastMessageAtMs: number;
  }
): Promise<boolean> {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(conversationId)) return false;
  const safeLang = VALID_LANGS.has(payload.language) ? payload.language : 'auto';
  const safeTitle = payload.title.trim().slice(0, 120) || 'Conversation';
  const ok = await commitOwnerDocumentWithServerTime(
    idToken,
    `users/${uid}/agentConversationIndex/${conversationId}`,
    {
      ownerId: uid,
      conversationId,
      title: safeTitle,
      projectId:
        payload.projectId && /^[a-zA-Z0-9_-]{1,128}$/.test(payload.projectId)
          ? payload.projectId
          : null,
      language: safeLang,
      keywords: payload.keywords
        .map((k) => k.trim().slice(0, 40))
        .filter(Boolean)
        .slice(0, 20),
      summaryPreview: payload.summaryPreview.trim().slice(0, 350),
      messageCount: Math.min(5000, Math.max(0, Math.round(payload.messageCount))),
      lastMessageAtMs: Math.max(0, Math.round(payload.lastMessageAtMs)),
    }
  );
  if (ok) invalidateUserMemoryCache(uid);
  return ok;
}

export interface FirestoreAgentConversationDoc {
  id: string;
  ownerId: string;
  title: string;
  visibility: 'private' | 'public';
  projectId: string | null;
  mode: 'chat' | 'voice';
  lastMessagePreview: string;
  messageCount: number;
  createdAtMs: number;
  updatedAtMs: number;
}

export async function fetchUserConversationsList(
  uid: string,
  idToken: string,
  limitCount = 100
): Promise<FirestoreAgentConversationDoc[]> {
  const rows = await runOwnerCollectionQuery(
    uid,
    idToken,
    'agentConversations',
    limitCount
  ).catch(() => []);
  const now = Date.now();
  return rows.map((raw) => ({
    id: String(raw.id ?? ''),
    ownerId: String(raw.ownerId ?? uid),
    title: String(raw.title ?? 'Conversation'),
    visibility: raw.visibility === 'public' ? 'public' : 'private',
    projectId:
      typeof raw.projectId === 'string' && raw.projectId ? raw.projectId : null,
    mode: raw.mode === 'voice' ? 'voice' : 'chat',
    lastMessagePreview: String(raw.lastMessagePreview ?? ''),
    messageCount: typeof raw.messageCount === 'number' ? raw.messageCount : 0,
    createdAtMs: typeof raw.createdAt === 'number' ? raw.createdAt : now,
    updatedAtMs: typeof raw.updatedAt === 'number' ? raw.updatedAt : now,
  }));
}

const ADMIN_EMAILS_SET = new Set([
  'biswasrintu62040@gmail.com',
  'arise3ra@gmail.com',
]);

const ACCESS_CACHE_TTL_MS = 20_000;
const accessCache = new Map<string, { checkedAtMs: number; allowed: boolean }>();

export function invalidateWorkspaceAccessCache(uid: string): void {
  accessCache.delete(uid);
}

/**
 * Verifies against Firestore (/workspaceUsers/{uid} and /appConfig/accessControl)
 * using the caller's own verified Firebase ID token that the user is not blocked/removed
 * and is permitted past Stop Approaching.
 */
export async function verifyWorkspaceAccessBackend(
  uid: string,
  email: string,
  idToken: string,
  bypassCache = false
): Promise<void> {
  const normalizedEmail = email.trim().toLowerCase();
  if (ADMIN_EMAILS_SET.has(normalizedEmail)) {
    return;
  }

  const now = Date.now();
  if (!bypassCache) {
    const cached = accessCache.get(uid);
    if (cached && cached.allowed && now - cached.checkedAtMs < ACCESS_CACHE_TTL_MS) {
      return;
    }
  }

  const baseUrl = getFirestoreBaseUrl();
  const [configResp, userResp] = await Promise.all([
    fetch(`${baseUrl}/appConfig/accessControl`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    }),
    fetch(`${baseUrl}/workspaceUsers/${encodeURIComponent(uid)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    }),
  ]);

  if (configResp.ok) {
    const configDoc = decodeFsDocument((await configResp.json()) as FsDocument);
    if (configDoc.stopApproaching === true) {
      accessCache.delete(uid);
      throw new Error(
        'Stop Approaching ON (Red) hai — abhi koi bhi user enter nahi kar sakta.'
      );
    }
  }

  if (userResp.ok) {
    const userDoc = decodeFsDocument((await userResp.json()) as FsDocument);
    const status = typeof userDoc.status === 'string' ? userDoc.status : 'approved';
    if (status === 'blocked') {
      accessCache.delete(uid);
      throw new Error(
        'आपका जीमेल एडमिन द्वारा ब्लॉक किया गया है। आप इस ऐप का उपयोग नहीं कर सकते।'
      );
    }
    if (status === 'removed') {
      accessCache.delete(uid);
      throw new Error(
        'एडमिन ने आपको वर्कस्पेस से हटा दिया है (Left/Removed)। दोबारा लॉगिन करें।'
      );
    }
    accessCache.set(uid, { checkedAtMs: now, allowed: true });
    if (accessCache.size > 200) {
      const oldest = accessCache.keys().next().value;
      if (oldest) accessCache.delete(oldest);
    }
    return;
  }

  if (userResp.status === 404) {
    // Stop Approaching is OFF (Green) and user has not been blocked — allow
    return;
  }

  throw new Error('Unable to verify workspace access status.');
}


