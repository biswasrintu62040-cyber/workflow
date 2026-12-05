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
  WEBSITE_CLIENT_LIMITS,
  type WebsiteClientFormValues,
  type WebsiteClientRecord,
  type WorkDealStatus,
} from '../types/client';

export type WorkClientsCollection =
  | 'websiteClients'
  | 'managementClients'
  | 'metaAdClients';

function sanitizeWorkClientPayload(values: WebsiteClientFormValues) {
  const name = values.name.trim().slice(0, WEBSITE_CLIENT_LIMITS.NAME_MAX);
  const phone = values.phone.trim().slice(0, WEBSITE_CLIENT_LIMITS.PHONE_MAX);
  const gmail = values.gmail.trim().slice(0, WEBSITE_CLIENT_LIMITS.GMAIL_MAX);
  const bio = values.bio.trim().slice(0, WEBSITE_CLIENT_LIMITS.BIO_MAX);
  const dealFinal = Boolean(values.dealFinal ?? false);
  const paymentPending = dealFinal ? Boolean(values.paymentPending ?? false) : false;
  const rawPrice = Number(values.price);
  const price =
    Number.isFinite(rawPrice) && rawPrice >= 0
      ? Math.min(
          WEBSITE_CLIENT_LIMITS.PRICE_MAX,
          Math.round(rawPrice * 100) / 100
        )
      : 0;

  if (!name && !phone && !gmail && !bio && price <= 0) {
    throw new Error(
      'Please enter at least one detail (name, number, Gmail, bio, or pricing).'
    );
  }

  return {
    name,
    phone,
    gmail,
    bio,
    price,
    dealFinal,
    paymentPending,
  };
}

function sanitizeMetaAdFields(values: WebsiteClientFormValues) {
  const rawDays = Number(values.adDurationDays);
  const adDurationDays =
    Number.isFinite(rawDays) && rawDays >= WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN
      ? Math.min(
          WEBSITE_CLIENT_LIMITS.AD_DURATION_MAX,
          Math.max(WEBSITE_CLIENT_LIMITS.AD_DURATION_MIN, Math.round(rawDays))
        )
      : WEBSITE_CLIENT_LIMITS.AD_DURATION_DEFAULT;

  const fallbackIso = new Date(
    Date.now() + adDurationDays * 24 * 60 * 60 * 1000
  ).toISOString();
  const trimmedEnd = (values.adEndsAt ?? '').trim();
  const parsedEnd = trimmedEnd ? new Date(trimmedEnd) : null;
  const adEndsAt =
    parsedEnd &&
    !Number.isNaN(parsedEnd.getTime()) &&
    trimmedEnd.length >= 10 &&
    trimmedEnd.length <= 40
      ? parsedEnd.toISOString()
      : fallbackIso;

  return {
    adDurationDays,
    adEndsAt,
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

function optionalTimestampToMs(ts: unknown): number | null {
  if (!ts) return null;
  if (ts instanceof Timestamp) {
    return ts.toMillis();
  }
  if (
    typeof ts === 'object' &&
    'toMillis' in ts &&
    typeof (ts as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return null;
}

export function subscribeWorkClients(
  collectionName: WorkClientsCollection,
  userId: string,
  onData: (clients: WebsiteClientRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `users/${userId}/${collectionName}`;
  const ref = collection(db, 'users', userId, collectionName);
  const q = query(ref, where('ownerId', '==', userId));

  return onSnapshot(
    q,
    (snapshot) => {
      const items: WebsiteClientRecord[] = snapshot.docs.map((docSnap) => {
        const data = docSnap.data();
        const dealFinal = Boolean(data.dealFinal ?? false);
        const paymentPending = dealFinal
          ? Boolean(data.paymentPending ?? false)
          : false;
        const createdAtMs = timestampToMs(data.createdAt);
        const updatedAtMs = timestampToMs(data.updatedAt);
        const rawFinalizedMs = optionalTimestampToMs(data.dealFinalizedAt);
        const dealFinalizedAtMs = dealFinal
          ? (rawFinalizedMs ?? updatedAtMs)
          : null;
        const price =
          typeof data.price === 'number' &&
          Number.isFinite(data.price) &&
          data.price >= 0
            ? data.price
            : 0;

        const adDurationDays =
          typeof data.adDurationDays === 'number' &&
          Number.isFinite(data.adDurationDays) &&
          data.adDurationDays >= 1
            ? Math.min(365, Math.round(data.adDurationDays))
            : undefined;
        const parsedAdEndMs =
          typeof data.adEndsAt === 'string'
            ? new Date(data.adEndsAt).getTime()
            : NaN;
        const adEndsAtMs = Number.isFinite(parsedAdEndMs)
          ? parsedAdEndMs
          : null;

        return {
          id: docSnap.id,
          ownerId: String(data.ownerId ?? userId),
          name: String(data.name ?? ''),
          phone: String(data.phone ?? ''),
          gmail: String(data.gmail ?? ''),
          bio: String(data.bio ?? ''),
          price,
          dealFinal,
          paymentPending,
          dealFinalizedAtMs,
          ...(adDurationDays !== undefined ? { adDurationDays } : {}),
          ...(adEndsAtMs !== null ? { adEndsAtMs } : {}),
          createdAtMs,
          updatedAtMs,
        };
      });

      // Recent to oldest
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

export async function createWorkClientRecord(
  collectionName: WorkClientsCollection,
  userId: string,
  values: WebsiteClientFormValues
): Promise<string> {
  const path = `users/${userId}/${collectionName}`;
  const payload = sanitizeWorkClientPayload(values);
  const metaExtra =
    collectionName === 'metaAdClients' ? sanitizeMetaAdFields(values) : {};

  try {
    const docRef = await addDoc(
      collection(db, 'users', userId, collectionName),
      {
        ownerId: userId,
        ...payload,
        ...metaExtra,
        dealFinalizedAt: payload.dealFinal ? serverTimestamp() : null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }
    );
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateWorkClientRecord(
  collectionName: WorkClientsCollection,
  userId: string,
  clientId: string,
  values: WebsiteClientFormValues,
  existingClient?: Pick<
    WebsiteClientRecord,
    'dealFinal' | 'paymentPending' | 'dealFinalizedAtMs'
  >
): Promise<void> {
  const path = `users/${userId}/${collectionName}/${clientId}`;
  const payload = sanitizeWorkClientPayload(values);
  const metaExtra =
    collectionName === 'metaAdClients' ? sanitizeMetaAdFields(values) : {};

  const updateBody: Record<string, unknown> = {
    ...payload,
    ...metaExtra,
    updatedAt: serverTimestamp(),
  };

  if (!payload.dealFinal) {
    updateBody.dealFinalizedAt = null;
  } else if (
    !existingClient?.dealFinal ||
    existingClient.dealFinalizedAtMs === null ||
    (existingClient.paymentPending && !payload.paymentPending)
  ) {
    updateBody.dealFinalizedAt = serverTimestamp();
  }

  try {
    await updateDoc(
      doc(db, 'users', userId, collectionName, clientId),
      updateBody
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function setWorkClientDealStatus(
  collectionName: WorkClientsCollection,
  userId: string,
  clientId: string,
  status: WorkDealStatus
): Promise<void> {
  const path = `users/${userId}/${collectionName}/${clientId}`;
  const dealFinal = status !== 'not_final';
  const paymentPending = status === 'final_unpaid';
  try {
    await updateDoc(doc(db, 'users', userId, collectionName, clientId), {
      dealFinal,
      paymentPending,
      dealFinalizedAt: dealFinal ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleWorkClientDealFinal(
  collectionName: WorkClientsCollection,
  userId: string,
  clientId: string,
  dealFinal: boolean
): Promise<void> {
  return setWorkClientDealStatus(
    collectionName,
    userId,
    clientId,
    dealFinal ? 'final_paid' : 'not_final'
  );
}

export async function deleteWorkClientRecord(
  collectionName: WorkClientsCollection,
  userId: string,
  clientId: string
): Promise<void> {
  const path = `users/${userId}/${collectionName}/${clientId}`;
  try {
    await deleteDoc(doc(db, 'users', userId, collectionName, clientId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export const subscribeWebsiteClients = (
  userId: string,
  onData: (clients: WebsiteClientRecord[]) => void,
  onError: (err: Error) => void
) => subscribeWorkClients('websiteClients', userId, onData, onError);

export const createWebsiteClientRecord = (
  userId: string,
  values: WebsiteClientFormValues
) => createWorkClientRecord('websiteClients', userId, values);

export const updateWebsiteClientRecord = (
  userId: string,
  clientId: string,
  values: WebsiteClientFormValues,
  existingClient?: Pick<
    WebsiteClientRecord,
    'dealFinal' | 'paymentPending' | 'dealFinalizedAtMs'
  >
) =>
  updateWorkClientRecord(
    'websiteClients',
    userId,
    clientId,
    values,
    existingClient
  );

export const setWebsiteClientDealStatus = (
  userId: string,
  clientId: string,
  status: WorkDealStatus
) => setWorkClientDealStatus('websiteClients', userId, clientId, status);

export const toggleWebsiteClientDealFinal = (
  userId: string,
  clientId: string,
  dealFinal: boolean
) => toggleWorkClientDealFinal('websiteClients', userId, clientId, dealFinal);

export const deleteWebsiteClientRecord = (userId: string, clientId: string) =>
  deleteWorkClientRecord('websiteClients', userId, clientId);

export const subscribeManagementClients = (
  userId: string,
  onData: (clients: WebsiteClientRecord[]) => void,
  onError: (err: Error) => void
) => subscribeWorkClients('managementClients', userId, onData, onError);

export const createManagementClientRecord = (
  userId: string,
  values: WebsiteClientFormValues
) => createWorkClientRecord('managementClients', userId, values);

export const updateManagementClientRecord = (
  userId: string,
  clientId: string,
  values: WebsiteClientFormValues,
  existingClient?: Pick<
    WebsiteClientRecord,
    'dealFinal' | 'paymentPending' | 'dealFinalizedAtMs'
  >
) =>
  updateWorkClientRecord(
    'managementClients',
    userId,
    clientId,
    values,
    existingClient
  );

export const setManagementClientDealStatus = (
  userId: string,
  clientId: string,
  status: WorkDealStatus
) => setWorkClientDealStatus('managementClients', userId, clientId, status);

export const toggleManagementClientDealFinal = (
  userId: string,
  clientId: string,
  dealFinal: boolean
) =>
  toggleWorkClientDealFinal('managementClients', userId, clientId, dealFinal);

export const deleteManagementClientRecord = (
  userId: string,
  clientId: string
) => deleteWorkClientRecord('managementClients', userId, clientId);

export const subscribeMetaAdClients = (
  userId: string,
  onData: (clients: WebsiteClientRecord[]) => void,
  onError: (err: Error) => void
) => subscribeWorkClients('metaAdClients', userId, onData, onError);

export const createMetaAdClientRecord = (
  userId: string,
  values: WebsiteClientFormValues
) => createWorkClientRecord('metaAdClients', userId, values);

export const updateMetaAdClientRecord = (
  userId: string,
  clientId: string,
  values: WebsiteClientFormValues,
  existingClient?: Pick<
    WebsiteClientRecord,
    'dealFinal' | 'paymentPending' | 'dealFinalizedAtMs'
  >
) =>
  updateWorkClientRecord(
    'metaAdClients',
    userId,
    clientId,
    values,
    existingClient
  );

export const setMetaAdClientDealStatus = (
  userId: string,
  clientId: string,
  status: WorkDealStatus
) => setWorkClientDealStatus('metaAdClients', userId, clientId, status);

export const toggleMetaAdClientDealFinal = (
  userId: string,
  clientId: string,
  dealFinal: boolean
) => toggleWorkClientDealFinal('metaAdClients', userId, clientId, dealFinal);

export const deleteMetaAdClientRecord = (userId: string, clientId: string) =>
  deleteWorkClientRecord('metaAdClients', userId, clientId);
