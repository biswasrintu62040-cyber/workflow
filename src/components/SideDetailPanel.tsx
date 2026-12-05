import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  Check,
  Edit3,
  Phone,
  Trash2,
  X,
} from 'lucide-react';
import {
  CLIENT_LIMITS,
  type ClientFormValues,
  type ClientRecord,
  type WorkSectionTarget,
} from '../types/client';
import {
  evaluateScheduleTiming,
  formatCleanSchedule,
  formatIstTimestamp,
  getIstQuickPresets,
  isoToIstDateTimeInputs,
  istDateTimeToIso,
} from '../utils/istTime';
import { KeywordTagInput } from './KeywordTagInput';

interface SideDetailPanelProps {
  client: ClientRecord | null;
  nowMs: number;
  existingKeywords: string[];
  saveSignal: number;
  onEditingChange: (isEditing: boolean) => void;
  onSaveClient: (clientId: string, values: ClientFormValues) => Promise<void>;
  onDeleteClient: (clientId: string) => Promise<void>;
  onKeywordClick: (kw: string) => void;
  onTransferToWork: (
    target: WorkSectionTarget,
    source: {
      name: string;
      phone: string;
      bio: string;
      scheduledIso: string;
      keywords: string[];
    }
  ) => void;
  onCloseMobile?: () => void;
}

const WORK_TARGETS: WorkSectionTarget[] = [
  'Website Development',
  'Management Development',
  'Meta Ad Development',
];

export function SideDetailPanel({
  client,
  nowMs,
  existingKeywords,
  saveSignal,
  onEditingChange,
  onSaveClient,
  onDeleteClient,
  onKeywordClick,
  onTransferToWork,
  onCloseMobile,
}: SideDetailPanelProps) {
  const [isEditing, setIsEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [phone, setPhone] = useState('');
  const [istDate, setIstDate] = useState('');
  const [istTime, setIstTime] = useState('');
  const [keywords, setKeywords] = useState<string[]>([]);

  useEffect(() => {
    setIsEditing(false);
    setConfirmDelete(false);
    setErrorMsg(null);
    onEditingChange(false);

    if (client) {
      const parts = isoToIstDateTimeInputs(client.scheduledAt);
      setName(client.name);
      setBio(client.bio);
      setPhone(client.phone);
      setIstDate(parts.date);
      setIstTime(parts.time);
      setKeywords(client.keywords);
    }
  }, [client?.id, client?.updatedAtMs]);

  useEffect(() => {
    onEditingChange(isEditing);
  }, [isEditing, onEditingChange]);

  const handleSave = async () => {
    if (!client) return;
    if (!name.trim() && !phone.trim() && !bio.trim() && keywords.length === 0) {
      setErrorMsg(
        'Please enter at least one detail (name, number, bio, or keyword).'
      );
      return;
    }

    const fallbackParts = isoToIstDateTimeInputs(client.scheduledAt);
    const safeDate = istDate || fallbackParts.date;
    const safeTime = istTime || fallbackParts.time;

    setSaving(true);
    setErrorMsg(null);
    try {
      await onSaveClient(client.id, {
        name,
        bio,
        phone,
        istDate: safeDate,
        istTime: safeTime,
        keywords,
      });
      setIsEditing(false);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not save changes.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRef = useRef(handleSave);
  handleSaveRef.current = handleSave;

  useEffect(() => {
    if (saveSignal > 0 && isEditing && client) {
      void handleSaveRef.current();
    }
  }, [saveSignal, isEditing, client]);

  const handleDelete = async () => {
    if (!client) return;
    setDeleting(true);
    setErrorMsg(null);
    try {
      await onDeleteClient(client.id);
      setConfirmDelete(false);
      onCloseMobile?.();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Could not delete client.'
      );
    } finally {
      setDeleting(false);
    }
  };

  if (!client) {
    return (
      <div className="border border-slate-200 rounded-xl bg-white p-6 text-center space-y-2">
        <p className="text-sm font-medium text-slate-900">
          Select a client to view bio &amp; details
        </p>
        <p className="text-xs text-slate-500 leading-relaxed">
          Click any compact client row on the left to inspect its bio, keywords, schedule timer, and edit options.
        </p>
      </div>
    );
  }

  const timing = evaluateScheduleTiming(client.scheduledAt, nowMs);
  const presets = getIstQuickPresets();
  const previewIso = istDateTimeToIso(istDate, istTime);

  const handleTransferClick = (target: WorkSectionTarget) => {
    if (isEditing) {
      const fallbackParts = isoToIstDateTimeInputs(client.scheduledAt);
      const safeDate = istDate || fallbackParts.date;
      const safeTime = istTime || fallbackParts.time;
      onTransferToWork(target, {
        name,
        phone,
        bio,
        scheduledIso: istDateTimeToIso(safeDate, safeTime),
        keywords,
      });
    } else {
      onTransferToWork(target, {
        name: client.name,
        phone: client.phone,
        bio: client.bio,
        scheduledIso: client.scheduledAt,
        keywords: client.keywords,
      });
    }
  };

  const renderTransferSection = () => (
    <div className="pt-4 border-t border-slate-100 space-y-2">
      <div className="text-xs font-medium text-slate-500">
        Send to Work Section
      </div>
      <div className="grid grid-cols-1 gap-1.5">
        {WORK_TARGETS.map((target) => (
          <button
            key={target}
            type="button"
            onClick={() => handleTransferClick(target)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-slate-50/70 hover:bg-blue-50 hover:border-blue-200 text-slate-700 hover:text-blue-700 text-xs font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer"
          >
            <span className="truncate">{target}</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0 text-slate-400" />
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div className="border border-slate-200 rounded-xl bg-white overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-medium text-slate-400">
            Client Details
          </div>
          <h2 className="text-base font-bold text-slate-900 truncate">
            {isEditing
              ? 'Edit Record'
              : client.name.trim() || client.phone.trim() || 'Saved Client'}
          </h2>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {!isEditing ? (
            <>
              <button
                type="button"
                onClick={() => setIsEditing(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit</span>
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete((prev) => !prev)}
                title="Delete client"
                aria-label="Delete client"
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                  confirmDelete
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-white text-slate-500 hover:text-red-600 hover:bg-red-50 border-slate-200'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Delete</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => {
                const parts = isoToIstDateTimeInputs(client.scheduledAt);
                setName(client.name);
                setBio(client.bio);
                setPhone(client.phone);
                setIstDate(parts.date);
                setIstTime(parts.time);
                setKeywords(client.keywords);
                setErrorMsg(null);
                setIsEditing(false);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          )}

          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="lg:hidden p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              aria-label="Close detail view"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-5 space-y-5">
        {confirmDelete && !isEditing && (
          <div className="p-3 rounded-lg border border-red-200 bg-red-50/80 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-red-700">
              Delete this client permanently?
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                disabled={deleting}
                className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md disabled:opacity-50 cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Confirm'}
              </button>
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700"
          >
            {errorMsg}
          </div>
        )}

        {!isEditing ? (
          <>
            <div className="space-y-4">
              <div>
                <div className="text-xs font-medium text-slate-400 mb-1">
                  Contact Number
                </div>
                <div className="flex items-center gap-2 text-sm font-mono text-slate-900 tabular-nums">
                  <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  <span>{client.phone.trim() || 'No number added'}</span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="flex items-center justify-between mb-1">
                  <span className="text-xs font-medium text-slate-400">
                    Schedule
                  </span>
                  <span
                    className={`inline-flex items-center gap-1.5 text-xs font-mono font-semibold tabular-nums ${
                      timing.phase === 'overdue'
                        ? 'text-red-600'
                        : timing.phase === 'warning'
                          ? 'text-amber-600'
                          : 'text-emerald-700'
                    }`}
                  >
                    {timing.phase === 'overdue' && (
                      <span className="w-2 h-2 rounded-full bg-red-600" />
                    )}
                    <span>{timing.timerLabel}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2 text-sm font-mono text-slate-900 tabular-nums">
                  <CalendarClock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span>{timing.dateTime12h}</span>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-medium text-slate-400 mb-1.5">
                  Bio / Caption
                </div>
                <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                  {client.bio || 'No bio or caption added.'}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-xs font-medium text-slate-400 mb-2">
                  Keywords
                </div>
                {client.keywords.length === 0 ? (
                  <p className="text-xs text-slate-400">No keywords tagged.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {client.keywords.map((kw) => (
                      <button
                        key={kw}
                        type="button"
                        onClick={() => onKeywordClick(kw)}
                        className="px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50/70 hover:bg-blue-100 border border-blue-200/80 rounded-md transition-colors cursor-pointer"
                      >
                        #{kw}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 space-y-1 text-[11px] font-mono text-slate-400 tabular-nums">
                <div>Added: {formatIstTimestamp(client.createdAtMs)}</div>
                <div>Updated: {formatIstTimestamp(client.updatedAtMs)}</div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100">
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Client</span>
                </button>
              ) : (
                <div className="p-3 rounded-lg border border-red-200 bg-red-50/70 flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-red-700">
                    Delete this record?
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleDelete}
                      disabled={deleting}
                      className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md disabled:opacity-50 cursor-pointer"
                    >
                      {deleting ? 'Deleting...' : 'Confirm'}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {renderTransferSection()}
          </>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Name
              </label>
              <input
                type="text"
                value={name}
                maxLength={CLIENT_LIMITS.NAME_MAX}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Number
              </label>
              <input
                type="text"
                value={phone}
                maxLength={CLIENT_LIMITS.PHONE_MAX}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Bio / Caption
              </label>
              <textarea
                rows={3}
                value={bio}
                maxLength={CLIENT_LIMITS.BIO_MAX}
                onChange={(e) => setBio(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10 resize-y"
              />
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">
                Schedule
              </label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="date"
                  value={istDate}
                  onChange={(e) => setIstDate(e.target.value)}
                  className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                />
                <input
                  type="time"
                  value={istTime}
                  onChange={(e) => setIstTime(e.target.value)}
                  className="px-2.5 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setIstDate(p.date);
                      setIstTime(p.time);
                    }}
                    className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                {formatCleanSchedule(previewIso)}
              </p>
            </div>

            <KeywordTagInput
              keywords={keywords}
              onChange={setKeywords}
              existingKeywords={existingKeywords}
            />

            <button
              type="button"
              onClick={handleSave}
              disabled={saving}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>{saving ? 'Saving...' : 'Save Details'}</span>
            </button>

            {renderTransferSection()}
          </div>
        )}
      </div>
    </div>
  );
}
