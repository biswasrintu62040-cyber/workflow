import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase';
import { AGENT_LIMITS } from '../types/agent';
import {
  getWorkDealStatus,
  type ClientRecord,
  type WebsiteClientRecord,
} from '../types/client';
import { notifyBackendIndexRefresh } from './agentService';

interface DesiredIndexEntry {
  entryId: string;
  sourceId: string;
  sourceType: 'details' | 'website' | 'management' | 'meta_ad';
  title: string;
  searchableText: string;
  statusLabel: string;
  amount: number;
  phone: string;
  timestampMs: number;
  fingerprint: string;
}

function buildDesiredEntries(params: {
  detailsClients: ClientRecord[];
  websiteClients: WebsiteClientRecord[];
  managementClients: WebsiteClientRecord[];
  metaAdClients: WebsiteClientRecord[];
}): DesiredIndexEntry[] {
  const entries: DesiredIndexEntry[] = [];
  const now = Date.now();

  for (const c of params.detailsClients) {
    const title = (c.name.trim() || c.phone.trim() || 'Details Client').slice(0, 140);
    const schedMs = Date.parse(c.scheduledAt);
    const statusLabel =
      Number.isFinite(schedMs) && schedMs <= now
        ? 'Overdue Schedule'
        : 'Scheduled';
    const searchableText = [
      'Details',
      c.name,
      c.phone,
      c.bio,
      c.keywords.map((k) => `#${k}`).join(' '),
      statusLabel,
    ]
      .filter(Boolean)
      .join(' | ')
      .slice(0, AGENT_LIMITS.SEARCHABLE_TEXT_MAX);

    const timestampMs = Number.isFinite(schedMs) ? schedMs : c.createdAtMs;
    const phone = c.phone.slice(0, 30);
    const fingerprint = `${title}|${searchableText}|${statusLabel}|0|${phone}|${timestampMs}`;
    entries.push({
      entryId: `details_${c.id}`,
      sourceId: c.id,
      sourceType: 'details',
      title,
      searchableText: searchableText || title,
      statusLabel,
      amount: 0,
      phone,
      timestampMs,
      fingerprint,
    });
  }

  const appendWork = (
    list: WebsiteClientRecord[],
    sourceType: 'website' | 'management' | 'meta_ad',
    moduleName: string
  ) => {
    for (const c of list) {
      const status = getWorkDealStatus(c);
      const statusLabel =
        status === 'final_paid'
          ? 'Deal Final (Paid)'
          : status === 'final_unpaid'
            ? 'Payment Pending'
            : 'Deal Not Final';
      const title = (
        c.name.trim() ||
        c.phone.trim() ||
        c.gmail.trim() ||
        `${moduleName} Client`
      ).slice(0, 140);
      const searchableText = [
        moduleName,
        c.name,
        c.phone,
        c.gmail,
        c.bio,
        statusLabel,
        `INR ${c.price}`,
        c.adDurationDays ? `${c.adDurationDays} days ad` : '',
      ]
        .filter(Boolean)
        .join(' | ')
        .slice(0, AGENT_LIMITS.SEARCHABLE_TEXT_MAX);

      const timestampMs = c.dealFinal
        ? (c.dealFinalizedAtMs ?? c.updatedAtMs)
        : c.createdAtMs;
      const amount = Math.min(1_000_000_000, Math.max(0, Number(c.price) || 0));
      const phone = c.phone.slice(0, 30);
      const fingerprint = `${title}|${searchableText}|${statusLabel}|${amount}|${phone}|${timestampMs}`;
      entries.push({
        entryId: `${sourceType}_${c.id}`,
        sourceId: c.id,
        sourceType,
        title,
        searchableText: searchableText || title,
        statusLabel,
        amount,
        phone,
        timestampMs,
        fingerprint,
      });
    }
  };

  appendWork(params.websiteClients, 'website', 'Website Development');
  appendWork(params.managementClients, 'management', 'Management Development');
  appendWork(params.metaAdClients, 'meta_ad', 'Meta Ad Development');

  return entries;
}

// Per-user in-memory fingerprint cache so incremental sync only writes true deltas
const syncedFingerprintsByUser = new Map<string, Map<string, string>>();

/**
 * Incrementally synchronizes Dashboard & Work records into /users/{userId}/companyIndex.
 * Writes ONLY added, modified, or deleted entries to minimize Firestore write units.
 */
export async function syncCompanySearchIndex(
  userId: string,
  sources: {
    detailsClients: ClientRecord[];
    websiteClients: WebsiteClientRecord[];
    managementClients: WebsiteClientRecord[];
    metaAdClients: WebsiteClientRecord[];
  },
  forceFullDiff = false
): Promise<{ upserted: number; removed: number; total: number }> {
  const desired = buildDesiredEntries(sources);
  const desiredMap = new Map(desired.map((e) => [e.entryId, e]));

  let knownMap = syncedFingerprintsByUser.get(userId);
  if (!knownMap || forceFullDiff) {
    knownMap = new Map<string, string>();
    try {
      const existingSnap = await getDocs(
        query(
          collection(db, 'users', userId, 'companyIndex'),
          where('ownerId', '==', userId),
          limit(500)
        )
      );
      for (const docSnap of existingSnap.docs) {
        const d = docSnap.data();
        const fp = `${String(d.title ?? '')}|${String(d.searchableText ?? '')}|${String(
          d.statusLabel ?? ''
        )}|${Number(d.amount ?? 0)}|${String(d.phone ?? '')}|${Number(
          d.timestampMs ?? 0
        )}`;
        knownMap.set(docSnap.id, fp);
      }
    } catch {
      // Proceed with empty map if initial fetch fails
    }
    syncedFingerprintsByUser.set(userId, knownMap);
  }

  const toUpsert: DesiredIndexEntry[] = [];
  for (const entry of desired) {
    if (knownMap.get(entry.entryId) !== entry.fingerprint) {
      toUpsert.push(entry);
    }
  }

  const toDelete: string[] = [];
  for (const existingId of knownMap.keys()) {
    if (!desiredMap.has(existingId)) {
      toDelete.push(existingId);
    }
  }

  if (toUpsert.length === 0 && toDelete.length === 0) {
    return { upserted: 0, removed: 0, total: desired.length };
  }

  // Commit in chunks of 400 (well under Firestore's 500 batch limit)
  const ops: Array<
    | { kind: 'upsert'; entry: DesiredIndexEntry }
    | { kind: 'delete'; entryId: string }
  > = [
    ...toUpsert.map((entry) => ({ kind: 'upsert' as const, entry })),
    ...toDelete.map((entryId) => ({ kind: 'delete' as const, entryId })),
  ];

  for (let i = 0; i < ops.length; i += 400) {
    const slice = ops.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const op of slice) {
      const ref = doc(db, 'users', userId, 'companyIndex', op.kind === 'upsert' ? op.entry.entryId : op.entryId);
      if (op.kind === 'upsert') {
        const e = op.entry;
        batch.set(ref, {
          ownerId: userId,
          sourceId: e.sourceId,
          sourceType: e.sourceType,
          title: e.title,
          searchableText: e.searchableText,
          statusLabel: e.statusLabel,
          amount: e.amount,
          phone: e.phone,
          timestampMs: e.timestampMs,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.delete(ref);
      }
    }
    await batch.commit();
  }

  // Update local fingerprint mirror
  for (const e of toUpsert) {
    knownMap.set(e.entryId, e.fingerprint);
  }
  for (const delId of toDelete) {
    knownMap.delete(delId);
  }

  // Notify backend to refresh its short-lived per-user search cache
  void notifyBackendIndexRefresh();

  return {
    upserted: toUpsert.length,
    removed: toDelete.length,
    total: desired.length,
  };
}
