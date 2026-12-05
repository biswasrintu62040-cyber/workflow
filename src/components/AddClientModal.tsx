import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CalendarClock, Check, X } from 'lucide-react';
import { CLIENT_LIMITS, type ClientFormValues } from '../types/client';
import {
  formatCleanSchedule,
  getIstDateAndTimeParts,
  getIstQuickPresets,
  istDateTimeToIso,
} from '../utils/istTime';
import { KeywordTagInput } from './KeywordTagInput';

interface AddClientModalProps {
  open: boolean;
  existingKeywords: string[];
  saveSignal: number;
  onDraftActiveChange: (active: boolean) => void;
  onClose: () => void;
  onCreate: (values: ClientFormValues) => Promise<void>;
}

export function AddClientModal({
  open,
  existingKeywords,
  saveSignal,
  onDraftActiveChange,
  onClose,
  onCreate,
}: AddClientModalProps) {
  const [name, setName] = useState('');
  const [bio, setBio] = useState('');
  const [phone, setPhone] = useState('');
  const [istDate, setIstDate] = useState('');
  const [istTime, setIstTime] = useState('');
  const [keywords, setKeywords] = useState<string[]>([]);
  const [hasCustomSchedule, setHasCustomSchedule] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      onDraftActiveChange(false);
      return;
    }

    const parts = getIstDateAndTimeParts(new Date());
    setName('');
    setBio('');
    setPhone('');
    setIstDate(parts.date);
    setIstTime(parts.time);
    setHasCustomSchedule(false);
    setKeywords([]);
    setErrorMsg(null);
    onDraftActiveChange(true);
  }, [open, onDraftActiveChange]);

  useEffect(() => {
    if (!open || hasCustomSchedule) return;
    const timer = window.setInterval(() => {
      const parts = getIstDateAndTimeParts(new Date());
      setIstDate(parts.date);
      setIstTime(parts.time);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, hasCustomSchedule]);

  const submitForm = async () => {
    if (!name.trim() && !phone.trim() && !bio.trim() && keywords.length === 0) {
      setErrorMsg(
        'Please enter at least one detail (name, number, bio, or keyword).'
      );
      return;
    }

    const fallbackParts = getIstDateAndTimeParts(new Date());
    const safeDate = istDate || fallbackParts.date;
    const safeTime = istTime || fallbackParts.time;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await onCreate({
        name,
        bio,
        phone,
        istDate: safeDate,
        istTime: safeTime,
        keywords,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Unable to save client.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const submitFormRef = useRef(submitForm);
  submitFormRef.current = submitForm;

  useEffect(() => {
    if (open && saveSignal > 0) {
      void submitFormRef.current();
    }
  }, [open, saveSignal]);

  if (!open) return null;

  const presets = getIstQuickPresets();
  const previewIso = istDateTimeToIso(istDate, istTime);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitForm();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/25 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-client-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[92vh] flex flex-col"
      >
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h2
              id="add-client-title"
              className="text-lg font-bold text-slate-900"
            >
              Add Client
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Saved clients sync automatically and rise to the top when due.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-50 rounded-lg cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-red-700"
            >
              {errorMsg}
            </div>
          )}

          <div>
            <label
              htmlFor="client-name"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Name
            </label>
            <input
              id="client-name"
              type="text"
              autoFocus
              maxLength={CLIENT_LIMITS.NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Enter client or member name (optional)"
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
            />
          </div>

          <div>
            <label
              htmlFor="client-bio"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Bio / Caption
            </label>
            <textarea
              id="client-bio"
              rows={3}
              maxLength={CLIENT_LIMITS.BIO_MAX}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Write a bio, project caption, or important note..."
              className="w-full px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10 resize-y"
            />
          </div>

          <div>
            <label
              htmlFor="client-phone"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Number
            </label>
            <input
              id="client-phone"
              type="tel"
              maxLength={CLIENT_LIMITS.PHONE_MAX}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+91 98765 43210 (optional)"
              className="w-full px-3.5 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10"
            />
          </div>

          <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-200 space-y-3">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
              <CalendarClock className="w-4 h-4 text-blue-600" />
              <span>Schedule</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="client-ist-date"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Date
                </label>
                <input
                  id="client-ist-date"
                  type="date"
                  required
                  value={istDate}
                  onChange={(e) => {
                    setHasCustomSchedule(true);
                    setIstDate(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>
              <div>
                <label
                  htmlFor="client-ist-time"
                  className="block text-[11px] text-slate-500 mb-1"
                >
                  Time
                </label>
                <input
                  id="client-ist-time"
                  type="time"
                  required
                  value={istTime}
                  onChange={(e) => {
                    setHasCustomSchedule(true);
                    setIstTime(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setHasCustomSchedule(true);
                    setIstDate(preset.date);
                    setIstTime(preset.time);
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="text-xs font-mono text-blue-700 tabular-nums">
              Scheduled for: {formatCleanSchedule(previewIso)}
            </div>
          </div>

          <KeywordTagInput
            keywords={keywords}
            onChange={setKeywords}
            existingKeywords={existingKeywords}
          />

          <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 rounded-lg cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              <Check className="w-4 h-4" />
              <span>{submitting ? 'Saving...' : 'Save Client'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
