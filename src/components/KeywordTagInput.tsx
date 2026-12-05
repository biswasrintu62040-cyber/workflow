import { useState, type KeyboardEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { CLIENT_LIMITS } from '../types/client';

interface KeywordTagInputProps {
  keywords: string[];
  onChange: (next: string[]) => void;
  existingKeywords: string[];
}

export function KeywordTagInput({
  keywords,
  onChange,
  existingKeywords,
}: KeywordTagInputProps) {
  const [draft, setDraft] = useState('');

  const addKeyword = (raw: string) => {
    const trimmed = raw.trim().slice(0, CLIENT_LIMITS.KEYWORD_MAX_LENGTH);
    if (!trimmed) return;
    if (keywords.length >= CLIENT_LIMITS.KEYWORDS_MAX_COUNT) return;
    const exists = keywords.some(
      (k) => k.toLowerCase() === trimmed.toLowerCase()
    );
    if (exists) {
      setDraft('');
      return;
    }
    onChange([...keywords, trimmed]);
    setDraft('');
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addKeyword(draft);
    } else if (e.key === 'Backspace' && !draft && keywords.length > 0) {
      onChange(keywords.slice(0, -1));
    }
  };

  const removeKeyword = (target: string) => {
    onChange(keywords.filter((k) => k !== target));
  };

  const suggestions = existingKeywords
    .filter(
      (ek) =>
        !keywords.some((k) => k.toLowerCase() === ek.toLowerCase()) &&
        (!draft.trim() ||
          ek.toLowerCase().includes(draft.trim().toLowerCase()))
    )
    .slice(0, 6);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-slate-700">
          Keywords (for instant smart search)
        </label>
        <span className="text-xs font-mono text-slate-400 tabular-nums">
          {keywords.length}/{CLIENT_LIMITS.KEYWORDS_MAX_COUNT}
        </span>
      </div>

      <div className="flex items-center gap-2">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={() => {
            if (draft.trim()) {
              addKeyword(draft);
            }
          }}
          maxLength={CLIENT_LIMITS.KEYWORD_MAX_LENGTH}
          placeholder="Type a keyword and press Enter (e.g. agency, youtube, VIP)"
          disabled={keywords.length >= CLIENT_LIMITS.KEYWORDS_MAX_COUNT}
          className="flex-1 px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-600/10 disabled:bg-slate-50"
        />
        <button
          type="button"
          onClick={() => addKeyword(draft)}
          disabled={
            !draft.trim() || keywords.length >= CLIENT_LIMITS.KEYWORDS_MAX_COUNT
          }
          className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 disabled:opacity-40 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Add</span>
        </button>
      </div>

      {keywords.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {keywords.map((kw) => (
            <button
              key={kw}
              type="button"
              onClick={() => removeKeyword(kw)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 text-xs font-medium text-blue-700 hover:bg-blue-100 transition-colors cursor-pointer"
              title="Remove keyword"
            >
              <span>{kw}</span>
              <X className="w-3 h-3" />
            </button>
          ))}
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-1">
          <span className="text-xs text-slate-400 mr-1">Quick add:</span>
          {suggestions.map((sug) => (
            <button
              key={sug}
              type="button"
              onClick={() => addKeyword(sug)}
              className="px-2 py-0.5 text-xs text-slate-600 bg-white border border-slate-200 rounded hover:border-blue-300 hover:text-blue-600 transition-colors cursor-pointer"
            >
              + {sug}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
