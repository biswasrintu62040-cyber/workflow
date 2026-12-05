export const CLIENT_LIMITS = {
  NAME_MIN: 0,
  NAME_MAX: 120,
  BIO_MAX: 1000,
  PHONE_MIN: 0,
  PHONE_MAX: 30,
  SCHEDULED_MIN: 10,
  SCHEDULED_MAX: 40,
  KEYWORDS_MAX_COUNT: 15,
  KEYWORD_MAX_LENGTH: 40,
} as const;

export const WEBSITE_CLIENT_LIMITS = {
  NAME_MIN: 0,
  NAME_MAX: 120,
  PHONE_MIN: 0,
  PHONE_MAX: 30,
  GMAIL_MIN: 0,
  GMAIL_MAX: 160,
  BIO_MAX: 1000,
  PRICE_DEFAULT: 5000,
  PRICE_MAX: 1000000000,
  AD_DURATION_MIN: 1,
  AD_DURATION_MAX: 365,
  AD_DURATION_DEFAULT: 7,
} as const;

export type ActiveWorkspaceSection =
  | 'admin-panel'
  | 'dashboard'
  | 'details'
  | 'Website Development'
  | 'Management Development'
  | 'Meta Ad Development'
  | 'smartest-agent';

export type SchedulePhase = 'overdue' | 'warning' | 'upcoming';

export interface ClientRecord {
  id: string;
  ownerId: string;
  name: string;
  bio: string;
  phone: string;
  scheduledAt: string; // ISO-8601 UTC timestamp
  keywords: string[];
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ClientFormValues {
  name: string;
  bio: string;
  phone: string;
  istDate: string; // YYYY-MM-DD in Asia/Kolkata
  istTime: string; // HH:mm in Asia/Kolkata
  keywords: string[];
}

export type WorkDealStatus = 'final_paid' | 'final_unpaid' | 'not_final';

export interface WebsiteClientRecord {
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

export function getWorkDealStatus(
  client: Pick<WebsiteClientRecord, 'dealFinal' | 'paymentPending'>
): WorkDealStatus {
  if (!client.dealFinal) return 'not_final';
  return client.paymentPending ? 'final_unpaid' : 'final_paid';
}

export interface WebsiteClientFormValues {
  name: string;
  phone: string;
  gmail: string;
  bio: string;
  price: number;
  dealFinal?: boolean;
  paymentPending?: boolean;
  adDurationDays?: number;
  adEndsAt?: string;
}

export interface SearchSuggestion {
  id: string;
  type: 'keyword' | 'client';
  label: string;
  sublabel?: string;
  count?: number;
  clientId?: string;
  score: number;
}

export interface RankedClient {
  client: ClientRecord;
  score: number;
  matchedKeywords: string[];
  matchedFields: Array<'keyword' | 'name' | 'phone' | 'bio'>;
}

export interface ScheduleTimingInfo {
  phase: SchedulePhase;
  diffMs: number;
  timerLabel: string;
  time12h: string;
  dateTime12h: string;
}

export interface ActivePopupAlert {
  key: string;
  clientId: string;
  clientName: string;
  clientPhone: string;
  milestone: 'warning' | 'due';
  message: string;
  time12h: string;
}

export type WorkSectionTarget = Exclude<
  ActiveWorkspaceSection,
  'admin-panel' | 'dashboard' | 'details' | 'smartest-agent'
>;

export interface WorkClientPrefill {
  nonce: number;
  name: string;
  phone: string;
  gmail: string;
  bio: string;
  price?: number;
  adDurationDays?: number;
  adEndsAtMs?: number | null;
}

