import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { RankedClient } from '../types/client';
import {
  evaluateScheduleTiming,
  formatOrdinalRank,
} from '../utils/istTime';
import { getHighlightSegments } from '../utils/smartSearch';

interface ClientCardProps {
  item: RankedClient;
  overdueRank: number | null; // 1 for 1st, 2 for 2nd, 3 for 3rd, etc. when overdue
  nowMs: number;
  selected: boolean;
  searchQuery: string;
  onSelect: () => void;
  onDelete: (clientId: string) => Promise<void>;
}

export function ClientCard({
  item,
  overdueRank,
  nowMs,
  selected,
  searchQuery,
  onSelect,
  onDelete,
}: ClientCardProps) {
  const { client } = item;
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const timing = evaluateScheduleTiming(client.scheduledAt, nowMs);
  const isOverdue = timing.phase === 'overdue';
  const isWarning = timing.phase === 'warning';

  const renderHighlighted = (text: string) => {
    const segments = getHighlightSegments(text, searchQuery);
    return segments.map((seg, idx) =>
      seg.match ? (
        <mark
          key={idx}
          className="bg-blue-50 text-blue-700 font-semibold rounded-xs px-0.5"
        >
          {seg.text}
        </mark>
      ) : (
        <span key={idx}>{seg.text}</span>
      )
    );
  };

  const handleConfirmDelete = async () => {
    setDeleting(true);
    try {
      await onDelete(client.id);
    } finally {
      setDeleting(false);
      setConfirmingDelete(false);
    }
  };

  return (
    <article
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      tabIndex={0}
      role="button"
      aria-pressed={selected}
      className={`group rounded-xl border bg-white px-4 py-3.5 transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600/30 ${
        selected
          ? 'border-blue-600 ring-1 ring-blue-600/20'
          : isOverdue
            ? 'border-red-200 hover:border-red-300'
            : 'border-slate-200 hover:border-slate-300'
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex items-center gap-3">
          {isOverdue && (
            <div className="flex items-center gap-1.5 shrink-0">
              <span
                aria-label="Due now"
                className="w-2.5 h-2.5 rounded-full bg-red-600"
              />
              {overdueRank !== null && (
                <span className="text-xs font-mono font-bold text-red-700 tabular-nums">
                  {formatOrdinalRank(overdueRank)}
                </span>
              )}
            </div>
          )}

          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 tracking-tight truncate">
              {renderHighlighted(
                client.name.trim() ||
                  client.phone.trim() ||
                  client.bio.trim().slice(0, 40) ||
                  'Saved Client'
              )}
            </h3>
            {client.name.trim() && client.phone.trim() && (
              <p className="text-xs font-mono text-slate-500 tabular-nums truncate mt-0.5">
                {renderHighlighted(client.phone)}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="text-right">
            <div
              className={`text-xs font-mono tabular-nums font-semibold ${
                isOverdue
                  ? 'text-red-600'
                  : isWarning
                    ? 'text-amber-600'
                    : 'text-slate-600'
              }`}
            >
              {timing.timerLabel}
            </div>
            <div className="text-[11px] font-mono text-slate-400 tabular-nums mt-0.5">
              {timing.time12h}
            </div>
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="pl-2.5 border-l border-slate-100 flex items-center"
          >
            {!confirmingDelete ? (
              <button
                type="button"
                onClick={() => setConfirmingDelete(true)}
                title="Delete client"
                aria-label={`Delete ${client.name}`}
                className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleConfirmDelete}
                  disabled={deleting}
                  className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 hover:bg-red-700 rounded-md disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? '...' : 'Delete'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="px-1.5 py-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  No
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
