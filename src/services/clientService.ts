import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  CLIENT_LIMITS,
  type ClientFormValues,
  type ClientRecord,
} from '../types/client';
import { istDateTimeToIso } from '../utils/istTime';

function sanitizeKeywords(rawKeywords: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const raw of rawKeywords) {
    const trimmed = raw.trim().slice(0, CLIENT_LIMITS.KEYWORD_MAX_LENGTH);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(trimmed);
    if (cleaned.length >= CLIENT_LIMITS.KEYWORDS_MAX_COUNT) break;
  }

  return cleaned;
}

function sanitizeClientPayload(values: ClientFormValues) {
  const name = values.name.trim().slice(0, CLIENT_LIMITS.NAME_MAX);
  const bio = values.bio.trim().slice(0, CLIENT_LIMITS.BIO_MAX);
  const phone = values.phone.trim().slice(0, CLIENT_LIMITS.PHONE_MAX);
  const scheduledAt = istDateTimeToIso(values.istDate, values.istTime).slice(
    0,
    CLIENT_LIMITS.SCHEDULED_MAX
  );
  const keywords = sanitizeKeywords(values.keywords);

  if (!name && !phone && !bio && keywords.length === 0) {
    throw new Error(
      'Please enter at least one detail (name, number, bio, or keyword).'
    );
  }

  return {
    name,
    bio,
    phone,
    scheduledAt,
    keywords,
  };
}

function timestampToMs(ts: unknown): number {
  if (ts instanceof Timestamp) {
    return ts.toMillis();
  }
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

export function subscribeClients(
  userId: string,
  onData: (clients: ClientRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/clients`;
  const clientsRef = collection(db, 'users', userId, 'clients');
  const q = query(clientsRef, where('ownerId', '==', userId));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ClientRecord[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        return {
          id: docSnap.id,
          ownerId: String(data.ownerId ?? userId),
          name: String(data.name ?? ''),
          bio: String(data.bio ?? ''),
          phone: String(data.phone ?? ''),
          scheduledAt: String(data.scheduledAt ?? new Date().toISOString()),
          keywords: Array.isArray(data.keywords)
            ? data.keywords.map((k) => String(k))
            : [],
          createdAtMs: timestampToMs(data.createdAt),
          updatedAtMs: timestampToMs(data.updatedAt),
        };
      });

      // Older entries always shift down; newest entry stays at the top
      items.sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(items);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function createClientRecord(
  userId: string,
  values: ClientFormValues
): Promise<string> {
  const path = `users/${userId}/clients`;
  const payload = sanitizeClientPayload(values);

  try {
    const docRef = await addDoc(collection(db, 'users', userId, 'clients'), {
      ownerId: userId,
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateClientRecord(
  userId: string,
  clientId: string,
  values: ClientFormValues
): Promise<void> {
  const path = `users/${userId}/clients/${clientId}`;
  const payload = sanitizeClientPayload(values);

  try {
    await updateDoc(doc(db, 'users', userId, 'clients', clientId), {
      ...payload,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteClientRecord(
  userId: string,
  clientId: string
): Promise<void> {
  const path = `users/${userId}/clients/${clientId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, 'clients', clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
