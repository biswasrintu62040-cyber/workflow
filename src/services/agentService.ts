import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  getGoogleSheetsAccessToken,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  AGENT_LIMITS,
  DEFAULT_AGENT_PROFILE,
  type AgentConversation,
  type AgentEngineStatus,
  type AgentLanguageCode,
  type AgentMessage,
  type AgentMode,
  type AgentProfile,
  type AgentProject,
  type AgentResponseStyle,
  type AgentTone,
  type AgentVoiceName,
  type GoogleSheetsSyncResult,
  type PublicChatMessageSnapshot,
  type PublicChatRecord,
} from '../types/agent';

function timestampToMs(ts: unknown): number {
  if (ts instanceof Timestamp) return ts.toMillis();
  if (
    ts &&
    typeof ts === 'object' &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return Date.now();
}

async function getBearerToken(): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Please sign in to use Smartest Agent.');
  }
  return currentUser.getIdToken();
}

async function buildAgentAuthHeaders(
  includeJson = false
): Promise<Record<string, string>> {
  const token = await getBearerToken();
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
  };
  const sheetsToken = getGoogleSheetsAccessToken();
  if (sheetsToken) {
    headers['X-Google-Sheets-Token'] = sheetsToken;
  }
  if (includeJson) {
    headers['Content-Type'] = 'application/json';
  }
  return headers;
}

export function makeSafeOwnerLabel(displayName: string | null | undefined): string {
  const cleaned = (displayName ?? '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '')
    .replace(/@/g, '')
    .trim()
    .slice(0, 50);
  return cleaned || 'Team Member';
}

// ==========================================
// 1. User Custom Instructions & Settings
// ==========================================

export function subscribeAgentProfile(
  userId: string,
  onData: (profile: AgentProfile) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${userId}/agentProfile/settings`;
  return onSnapshot(
    doc(db, 'users', userId, 'agentProfile', 'settings'),
    (snap) => {
      if (!snap.exists()) {
        onData({ ...DEFAULT_AGENT_PROFILE });
        return;
      }
      const d = snap.data();
      onData({
        customPrompt: String(d.customPrompt ?? ''),
        preferredLanguage: (d.preferredLanguage ?? 'auto') as AgentLanguageCode,
        responseStyle: (d.responseStyle ?? 'balanced') as AgentResponseStyle,
        tone: (d.tone ?? 'professional') as AgentTone,
        voiceName: (d.voiceName ?? 'Zephyr') as AgentVoiceName,
        autoSaveVoiceTranscript:
          typeof d.autoSaveVoiceTranscript === 'boolean'
            ? d.autoSaveVoiceTranscript
            : true,
        googleSheetId:
          typeof d.googleSheetId === 'string' && d.googleSheetId.trim()
            ? d.googleSheetId.trim()
            : null,
        updatedAtMs: timestampToMs(d.updatedAt),
      });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.GET, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function saveAgentProfile(
  userId: string,
  profile: AgentProfile
): Promise<void> {
  const path = `users/${userId}/agentProfile/settings`;
  const ref = doc(db, 'users', userId, 'agentProfile', 'settings');
  const sanitized: Record<string, unknown> = {
    customPrompt: profile.customPrompt
      .trim()
      .slice(0, AGENT_LIMITS.CUSTOM_PROMPT_MAX),
    preferredLanguage: profile.preferredLanguage,
    responseStyle: profile.responseStyle,
    tone: profile.tone,
    voiceName: profile.voiceName.slice(0, 40) || 'Zephyr',
    autoSaveVoiceTranscript: Boolean(profile.autoSaveVoiceTranscript),
  };
  if (profile.googleSheetId !== undefined) {
    const cleanedId =
      typeof profile.googleSheetId === 'string'
        ? profile.googleSheetId.trim().slice(0, 128)
        : '';
    sanitized.googleSheetId = cleanedId || null;
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: userId,
        googleSheetId: null,
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    void syncAgentEntityToBackend({ kind: 'profile' });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function resetAgentProfile(
  userId: string,
  preserveGoogleSheetId?: string | null
): Promise<void> {
  return saveAgentProfile(userId, {
    ...DEFAULT_AGENT_PROFILE,
    googleSheetId: preserveGoogleSheetId ?? null,
  });
}

// ==========================================
// 2. Private User Projects
// ==========================================

export function subscribeAgentProjects(
  userId: string,
  onData: (projects: AgentProject[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${userId}/agentProjects`;
  const q = query(
    collection(db, 'users', userId, 'agentProjects'),
    where('ownerId', '==', userId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AgentProject[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId ?? userId),
          name: String(d.name ?? 'Untitled Project'),
          description: String(d.description ?? ''),
          instructions: String(d.instructions ?? ''),
          createdAtMs: timestampToMs(d.createdAt),
          updatedAtMs: timestampToMs(d.updatedAt),
        };
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createAgentProject(
  userId: string,
  values: { name: string; description: string; instructions: string }
): Promise<string> {
  const path = `users/${userId}/agentProjects`;
  const name = values.name.trim().slice(0, AGENT_LIMITS.PROJECT_NAME_MAX);
  if (!name) throw new Error('Project name is required.');
  try {
    const ref = await addDoc(collection(db, 'users', userId, 'agentProjects'), {
      ownerId: userId,
      name,
      description: values.description
        .trim()
        .slice(0, AGENT_LIMITS.PROJECT_DESC_MAX),
      instructions: values.instructions
        .trim()
        .slice(0, AGENT_LIMITS.PROJECT_INSTRUCTIONS_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    void syncAgentEntityToBackend({
      kind: 'project',
      projectId: ref.id,
      name,
      description: values.description.trim().slice(0, AGENT_LIMITS.PROJECT_DESC_MAX),
      instructions: values.instructions
        .trim()
        .slice(0, AGENT_LIMITS.PROJECT_INSTRUCTIONS_MAX),
      conversationCount: 0,
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAgentProject(
  userId: string,
  projectId: string,
  values: { name: string; description: string; instructions: string }
): Promise<void> {
  const path = `users/${userId}/agentProjects/${projectId}`;
  const name = values.name.trim().slice(0, AGENT_LIMITS.PROJECT_NAME_MAX);
  if (!name) throw new Error('Project name is required.');
  try {
    await updateDoc(doc(db, 'users', userId, 'agentProjects', projectId), {
      name,
      description: values.description
        .trim()
        .slice(0, AGENT_LIMITS.PROJECT_DESC_MAX),
      instructions: values.instructions
        .trim()
        .slice(0, AGENT_LIMITS.PROJECT_INSTRUCTIONS_MAX),
      updatedAt: serverTimestamp(),
    });
    void syncAgentEntityToBackend({
      kind: 'project',
      projectId,
      name,
      description: values.description.trim().slice(0, AGENT_LIMITS.PROJECT_DESC_MAX),
      instructions: values.instructions
        .trim()
        .slice(0, AGENT_LIMITS.PROJECT_INSTRUCTIONS_MAX),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAgentProject(
  userId: string,
  projectId: string,
  conversationsInProject: AgentConversation[]
): Promise<void> {
  const path = `users/${userId}/agentProjects/${projectId}`;
  try {
    const batch = writeBatch(db);
    for (const conv of conversationsInProject) {
      batch.update(
        doc(db, 'users', userId, 'agentConversations', conv.id),
        {
          projectId: null,
          updatedAt: serverTimestamp(),
        }
      );
    }
    batch.delete(doc(db, 'users', userId, 'agentProjects', projectId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ==========================================
// 3. Private Conversations & Messages
// ==========================================

export function subscribeAgentConversations(
  userId: string,
  onData: (conversations: AgentConversation[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${userId}/agentConversations`;
  const q = query(
    collection(db, 'users', userId, 'agentConversations'),
    where('ownerId', '==', userId),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AgentConversation[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const visibility = d.visibility === 'public' ? 'public' : 'private';
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId ?? userId),
          title: String(d.title ?? 'New Chat'),
          visibility,
          shareId:
            visibility === 'public' && typeof d.shareId === 'string'
              ? d.shareId
              : null,
          projectId: typeof d.projectId === 'string' ? d.projectId : null,
          mode: d.mode === 'voice' ? 'voice' : 'chat',
          lastMessagePreview: String(d.lastMessagePreview ?? ''),
          messageCount:
            typeof d.messageCount === 'number' ? d.messageCount : 0,
          createdAtMs: timestampToMs(d.createdAt),
          updatedAtMs: timestampToMs(d.updatedAt),
        };
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeConversationMessages(
  userId: string,
  conversationId: string,
  onData: (messages: AgentMessage[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = `users/${userId}/agentConversations/${conversationId}/messages`;
  const q = query(
    collection(
      db,
      'users',
      userId,
      'agentConversations',
      conversationId,
      'messages'
    ),
    where('ownerId', '==', userId),
    where('conversationId', '==', conversationId),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: AgentMessage[] = snap.docs.map((docSnap) => {
        const d = docSnap.data({ serverTimestamps: 'estimate' });
        return {
          id: docSnap.id,
          ownerId: String(d.ownerId ?? userId),
          conversationId: String(d.conversationId ?? conversationId),
          role: d.role === 'assistant' ? 'assistant' : 'user',
          content: String(d.content ?? ''),
          mode: d.mode === 'voice' ? 'voice' : 'chat',
          sources: Array.isArray(d.sources) ? d.sources.map(String) : [],
          createdAtMs: timestampToMs(d.createdAt),
        };
      });
      items.sort((a, b) => a.createdAtMs - b.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createAgentConversation(
  userId: string,
  options?: { title?: string; projectId?: string | null; mode?: AgentMode }
): Promise<string> {
  const path = `users/${userId}/agentConversations`;
  const title = (options?.title?.trim() || 'New Chat').slice(
    0,
    AGENT_LIMITS.CONVERSATION_TITLE_MAX
  );
  try {
    const ref = await addDoc(
      collection(db, 'users', userId, 'agentConversations'),
      {
        ownerId: userId,
        title,
        visibility: 'private',
        shareId: null,
        projectId: options?.projectId ?? null,
        mode: options?.mode ?? 'chat',
        lastMessagePreview: '',
        messageCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function appendAgentMessage(
  userId: string,
  conversationId: string,
  params: {
    role: 'user' | 'assistant';
    content: string;
    mode: AgentMode;
    sources?: string[];
    nextMessageCount: number;
  }
): Promise<string> {
  const path = `users/${userId}/agentConversations/${conversationId}/messages`;
  const trimmed = params.content.trim().slice(0, AGENT_LIMITS.MESSAGE_CONTENT_MAX);
  if (!trimmed) throw new Error('Message content cannot be empty.');

  const cleanSources = (params.sources ?? [])
    .map((s) => s.trim().slice(0, 160))
    .filter(Boolean)
    .slice(0, AGENT_LIMITS.SOURCES_MAX);

  try {
    const msgRef = await addDoc(
      collection(
        db,
        'users',
        userId,
        'agentConversations',
        conversationId,
        'messages'
      ),
      {
        ownerId: userId,
        conversationId,
        role: params.role,
        content: trimmed,
        mode: params.mode,
        sources: cleanSources,
        createdAt: serverTimestamp(),
      }
    );

    await updateDoc(
      doc(db, 'users', userId, 'agentConversations', conversationId),
      {
        lastMessagePreview: trimmed.replace(/\s+/g, ' ').slice(0, AGENT_LIMITS.PREVIEW_MAX),
        messageCount: Math.min(5000, Math.max(1, params.nextMessageCount)),
        mode: params.mode,
        updatedAt: serverTimestamp(),
      }
    );

    return msgRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateConversationMeta(
  userId: string,
  conversationId: string,
  updates: { title?: string; projectId?: string | null }
): Promise<void> {
  const path = `users/${userId}/agentConversations/${conversationId}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.title !== undefined) {
    const t = updates.title.trim().slice(0, AGENT_LIMITS.CONVERSATION_TITLE_MAX);
    if (!t) throw new Error('Conversation title cannot be empty.');
    payload.title = t;
  }
  if (updates.projectId !== undefined) {
    payload.projectId = updates.projectId;
  }

  try {
    await updateDoc(
      doc(db, 'users', userId, 'agentConversations', conversationId),
      payload
    );
    if (updates.title !== undefined || updates.projectId !== undefined) {
      void syncAgentEntityToBackend({
        kind: 'conversation_meta',
        conversationId,
        ...(updates.title !== undefined ? { title: payload.title } : {}),
        ...(updates.projectId !== undefined
          ? { projectId: updates.projectId }
          : {}),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchConversationMessagesOnce(
  userId: string,
  conversationId: string
): Promise<AgentMessage[]> {
  const path = `users/${userId}/agentConversations/${conversationId}/messages`;
  try {
    const snap = await getDocs(
      query(
        collection(
          db,
          'users',
          userId,
          'agentConversations',
          conversationId,
          'messages'
        ),
        where('ownerId', '==', userId),
        where('conversationId', '==', conversationId),
        limit(200)
      )
    );
    const items: AgentMessage[] = snap.docs.map((docSnap) => {
      const d = docSnap.data({ serverTimestamps: 'estimate' });
      return {
        id: docSnap.id,
        ownerId: String(d.ownerId ?? userId),
        conversationId: String(d.conversationId ?? conversationId),
        role: d.role === 'assistant' ? 'assistant' : 'user',
        content: String(d.content ?? ''),
        mode: d.mode === 'voice' ? 'voice' : 'chat',
        sources: Array.isArray(d.sources) ? d.sources.map(String) : [],
        createdAtMs: timestampToMs(d.createdAt),
      };
    });
    items.sort((a, b) => a.createdAtMs - b.createdAtMs);
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteAgentConversation(
  userId: string,
  conversation: Pick<AgentConversation, 'id' | 'shareId'>
): Promise<void> {
  const path = `users/${userId}/agentConversations/${conversation.id}`;
  try {
    // Delete messages subcollection first
    const msgsSnap = await getDocs(
      query(
        collection(
          db,
          'users',
          userId,
          'agentConversations',
          conversation.id,
          'messages'
        ),
        where('ownerId', '==', userId),
        where('conversationId', '==', conversation.id),
        limit(200)
      )
    );

    const batch = writeBatch(db);
    for (const msgDoc of msgsSnap.docs) {
      batch.delete(msgDoc.ref);
    }
    if (conversation.shareId) {
      batch.delete(doc(db, 'publicChats', conversation.shareId));
    }
    batch.delete(
      doc(db, 'users', userId, 'agentConversationIndex', conversation.id)
    );
    batch.delete(
      doc(
        db,
        'users',
        userId,
        'agentMemory',
        `mem_conv_${conversation.id.slice(0, 110)}`
      )
    );
    batch.delete(
      doc(db, 'users', userId, 'agentConversations', conversation.id)
    );
    await batch.commit();
    void notifyBackendIndexRefresh();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearAllAgentHistory(
  userId: string,
  conversations: AgentConversation[]
): Promise<void> {
  for (const conv of conversations) {
    await deleteAgentConversation(userId, conv);
  }
}

// ==========================================
// 4. Single-Conversation Public Sharing & Revocation
// ==========================================

export function subscribePublicChats(
  onData: (chats: PublicChatRecord[]) => void,
  onError?: (err: Error) => void
): () => void {
  const path = 'publicChats';
  const q = query(
    collection(db, 'publicChats'),
    where('visibility', '==', 'public'),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const items: PublicChatRecord[] = snap.docs.map((docSnap) => {
        const d = docSnap.data();
        const rawMsgs = Array.isArray(d.messages) ? d.messages : [];
        const messages: PublicChatMessageSnapshot[] = rawMsgs
          .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
          .map((m) => ({
            role: m.role === 'assistant' ? 'assistant' : 'user',
            content: String(m.content ?? ''),
            createdAtMs:
              typeof m.createdAtMs === 'number' ? m.createdAtMs : Date.now(),
          }));

        return {
          id: docSnap.id,
          shareId: String(d.shareId ?? docSnap.id),
          ownerId: String(d.ownerId ?? ''),
          ownerLabel: String(d.ownerLabel ?? 'Team Member'),
          conversationId: String(d.conversationId ?? ''),
          title: String(d.title ?? 'Shared Conversation'),
          visibility: 'public',
          messages,
          messageCount:
            typeof d.messageCount === 'number' ? d.messageCount : messages.length,
          createdAtMs: timestampToMs(d.createdAt),
          updatedAtMs: timestampToMs(d.updatedAt),
        };
      });
      items.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

/**
 * Publishes ONLY the selected conversation to /publicChats/{shareId} with zero PII
 * (no email, no other conversations). Atomic writeBatch updates both docs together.
 */
export async function publishConversationToPublic(
  userId: string,
  ownerDisplayName: string | null | undefined,
  conversation: AgentConversation,
  messagesInput?: AgentMessage[]
): Promise<string> {
  const messages =
    messagesInput && messagesInput.length > 0
      ? messagesInput
      : await fetchConversationMessagesOnce(userId, conversation.id);

  if (messages.length === 0) {
    throw new Error('Cannot share an empty conversation. Send at least one message first.');
  }

  const shareId =
    conversation.shareId ||
    `pub_${conversation.id.slice(0, 12)}_${Date.now().toString(36)}`;
  const publicRef = doc(db, 'publicChats', shareId);
  const convRef = doc(db, 'users', userId, 'agentConversations', conversation.id);

  const snapshotMessages: PublicChatMessageSnapshot[] = messages
    .slice(-AGENT_LIMITS.PUBLIC_MESSAGES_MAX)
    .map((m) => ({
      role: m.role,
      content: m.content.slice(0, 8000),
      createdAtMs: m.createdAtMs,
    }));

  const safeTitle = conversation.title
    .trim()
    .slice(0, AGENT_LIMITS.CONVERSATION_TITLE_MAX) || 'Shared Conversation';
  const ownerLabel = makeSafeOwnerLabel(ownerDisplayName);

  try {
    const batch = writeBatch(db);
    if (conversation.shareId) {
      batch.update(publicRef, {
        title: safeTitle,
        messages: snapshotMessages,
        messageCount: snapshotMessages.length,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(publicRef, {
        shareId,
        ownerId: userId,
        ownerLabel,
        conversationId: conversation.id,
        title: safeTitle,
        visibility: 'public',
        messages: snapshotMessages,
        messageCount: snapshotMessages.length,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(convRef, {
      visibility: 'public',
      shareId,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return shareId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `publicChats/${shareId}`);
  }
}

/**
 * Immediately revokes public access by deleting /publicChats/{shareId} and
 * restoring the conversation to private in a single atomic batch.
 */
export async function revokeConversationPublicShare(
  userId: string,
  conversationId: string,
  shareId: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'publicChats', shareId));
    batch.update(
      doc(db, 'users', userId, 'agentConversations', conversationId),
      {
        visibility: 'private',
        shareId: null,
        updatedAt: serverTimestamp(),
      }
    );
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `publicChats/${shareId}`);
  }
}

export async function revokePublicChatRecordDirectly(
  userId: string,
  publicChat: PublicChatRecord
): Promise<void> {
  try {
    const convRef = doc(
      db,
      'users',
      userId,
      'agentConversations',
      publicChat.conversationId
    );
    const convSnap = await getDoc(convRef);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'publicChats', publicChat.shareId));
    if (convSnap.exists()) {
      batch.update(convRef, {
        visibility: 'private',
        shareId: null,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    // Fallback to deleting the public record directly if original conversation was removed
    try {
      await deleteDoc(doc(db, 'publicChats', publicChat.shareId));
    } catch (innerErr) {
      handleFirestoreError(
        innerErr,
        OperationType.DELETE,
        `publicChats/${publicChat.shareId}`
      );
    }
  }
}

// ==========================================
// 5. Backend API Clients (Groq Text Chat & Health)
// ==========================================

export async function fetchAgentEngineHealth(): Promise<AgentEngineStatus> {
  const token = await getBearerToken();
  const resp = await fetch('/api/agent/health', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(
      (err as { error?: string }).error || 'Failed to check Smartest Agent status.'
    );
  }
  return (await resp.json()) as AgentEngineStatus;
}

export async function notifyBackendIndexRefresh(): Promise<void> {
  try {
    const token = await getBearerToken();
    await fetch('/api/agent/index/refresh', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } catch {
    // Non-fatal background cache refresh
  }
}

export async function syncAgentEntityToBackend(
  payload: Record<string, unknown>
): Promise<void> {
  try {
    const headers = await buildAgentAuthHeaders(true);
    await fetch('/api/agent/sync', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal background sync
  }
}

export async function bootstrapAndSyncGoogleSheet(
  existingSheetId?: string | null
): Promise<GoogleSheetsSyncResult> {
  const sheetsToken = getGoogleSheetsAccessToken();
  if (!sheetsToken) {
    throw new Error(
      'Please sign in with Google to authorize Google Sheets access first.'
    );
  }
  const headers = await buildAgentAuthHeaders(true);
  const resp = await fetch('/api/agent/sheets/sync-all', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      spreadsheetId: existingSheetId ?? null,
    }),
  });
  const data = (await resp.json().catch(() => ({}))) as Partial<
    GoogleSheetsSyncResult & { error?: string }
  >;
  if (!resp.ok || !data.spreadsheetId) {
    throw new Error(
      data.error ||
        `Failed to connect and sync Google Sheets (${resp.status}).`
    );
  }
  return data as GoogleSheetsSyncResult;
}

export async function requestAutoConversationTitle(
  userMessage: string,
  assistantReply: string
): Promise<string> {
  const fallback = userMessage.trim().slice(0, 48) || 'New Conversation';
  try {
    const token = await getBearerToken();
    const resp = await fetch('/api/agent/title', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ userMessage, assistantReply }),
    });
    if (!resp.ok) return fallback;
    const data = (await resp.json()) as { title?: string };
    return data.title?.trim() || fallback;
  } catch {
    return fallback;
  }
}

export interface StreamAgentReplyCallbacks {
  onMeta?: (meta: {
    provider: string;
    model: string;
    detectedLanguage?: string;
  }) => void;
  onToolStatus?: (label: string) => void;
  onDelta: (chunk: string) => void;
  onReset?: () => void;
  signal?: AbortSignal;
}

export async function streamSmartestAgentChat(
  params: {
    conversationId: string | null;
    conversationTitle?: string;
    message: string;
    history: Array<{ role: 'user' | 'assistant'; content: string }>;
    projectId: string | null;
  },
  callbacks: StreamAgentReplyCallbacks
): Promise<{ text: string; sources: string[]; model: string }> {
  const headers = await buildAgentAuthHeaders(true);
  const resp = await fetch('/api/agent/chat', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
    signal: callbacks.signal,
  });

  if (!resp.ok) {
    const errBody = await resp.json().catch(() => ({}));
    throw new Error(
      (errBody as { error?: string }).error ||
        `Smartest Agent error (${resp.status})`
    );
  }

  if (!resp.body) {
    throw new Error('No response stream received from Smartest Agent.');
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';
  let sources: string[] = [];
  let model = 'openai/gpt-oss-20b';

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const blocks = buffer.split('\n\n');
    buffer = blocks.pop() ?? '';

    for (const block of blocks) {
      const lines = block.split('\n');
      let eventName = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLine += line.slice(5).trim();
        }
      }
      if (!dataLine) continue;

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(dataLine) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (eventName === 'meta') {
        if (typeof parsed.model === 'string') model = parsed.model;
        callbacks.onMeta?.({
          provider: String(parsed.provider ?? 'Groq'),
          model,
        });
      } else if (eventName === 'tool') {
        if (typeof parsed.label === 'string') {
          callbacks.onToolStatus?.(parsed.label);
        }
      } else if (eventName === 'reset') {
        fullText = '';
        callbacks.onReset?.();
      } else if (eventName === 'delta') {
        if (typeof parsed.text === 'string' && parsed.text) {
          fullText += parsed.text;
          callbacks.onDelta(parsed.text);
        }
      } else if (eventName === 'done') {
        if (typeof parsed.text === 'string' && parsed.text.trim()) {
          fullText = parsed.text;
        }
        if (Array.isArray(parsed.sources)) {
          sources = parsed.sources.map(String);
        }
        if (typeof parsed.model === 'string') {
          model = parsed.model;
        }
      } else if (eventName === 'error') {
        throw new Error(
          typeof parsed.message === 'string'
            ? parsed.message
            : 'Smartest Agent encountered an error.'
        );
      }
    }
  }

  return { text: fullText.trim(), sources, model };
}
