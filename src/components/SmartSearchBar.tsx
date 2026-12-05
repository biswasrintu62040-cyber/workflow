import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Hash, Search, User, X } from 'lucide-react';
import type { ClientRecord, SearchSuggestion } from '../types/client';
import {
  buildAutocompleteSuggestions,
  getHighlightSegments,
} from '../utils/smartSearch';

interface SmartSearchBarProps {
  clients: ClientRecord[];
  query: string;
  onQueryChange: (q: string) => void;
  activeKeyword: string | null;
  onSelectKeyword: (kw: string | null) => void;
  onSelectClient: (clientId: string) => void;
}

export function SmartSearchBar({
  clients,
  query,
  onQueryChange,
  activeKeyword,
  onSelectKeyword,
  onSelectClient,
}: SmartSearchBarProps) {
  const [open, setOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const suggestions = useMemo(
    () => buildAutocompleteSuggestions(clients, query),
    [clients, query]
  );

  useEffect(() => {
    setHighlightedIdx(-1);
  }, [query]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const chooseSuggestion = (item: SearchSuggestion) => {
    if (item.type === 'keyword') {
      onSelectKeyword(item.label);
      onQueryChange('');
    } else if (item.clientId) {
      onSelectClient(item.clientId);
      onQueryChange(item.label);
    }
    setOpen(false);
    inputRef.current?.blur();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      setOpen(true);
      return;
    }

    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        suggestions.length ? (prev + 1) % suggestions.length : -1
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightedIdx((prev) =>
        suggestions.length
          ? (prev - 1 + suggestions.length) % suggestions.length
          : -1
      );
    } else if (e.key === 'Enter' && highlightedIdx >= 0) {
      e.preventDefault();
      const chosen = suggestions[highlightedIdx];
      if (chosen) chooseSuggestion(chosen);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const renderHighlighted = (text: string) => {
    const segments = getHighlightSegments(text, query);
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

  const keywordItems = suggestions.filter((s) => s.type === 'keyword');
  const clientItems = suggestions.filter((s) => s.type === 'client');

  return (
    <div ref={containerRef} className="relative flex-1 max-w-xl">
      <div className="flex items-center gap-2 px-3.5 py-2 bg-white border border-slate-200 rounded-xl focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-600/10 transition-shadow">
        <Search className="w-4 h-4 text-slate-400 shrink-0" />

        {activeKeyword && (
          <button
            type="button"
            onClick={() => onSelectKeyword(null)}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-xs font-medium text-blue-700 hover:bg-blue-100 shrink-0 cursor-pointer"
            title="Clear keyword filter"
          >
            <span>#{activeKeyword}</span>
            <X className="w-3 h-3" />
          </button>
        )}

        <input
          ref={inputRef}
          type="text"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            onQueryChange(e.target.value);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search keywords, names, bio, or numbers (e.g. a, ए)..."
          aria-label="Search clients and keywords"
          className="w-full text-sm text-slate-900 placeholder:text-slate-400 bg-transparent focus:outline-none"
        />

        {(query || activeKeyword) && (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              onSelectKeyword(null);
              inputRef.current?.focus();
            }}
            className="p-1 text-slate-400 hover:text-slate-700 rounded-md cursor-pointer shrink-0"
            aria-label="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1.5 bg-white border border-slate-200 rounded-xl shadow-lg shadow-slate-900/5 overflow-hidden z-40"
        >
          {keywordItems.length > 0 && (
            <div className="py-1.5">
              <div className="px-3.5 py-1 text-[11px] font-medium text-slate-400">
                {query.trim() ? 'Matching Keywords' : 'Popular Keywords'}
              </div>
              {keywordItems.map((item) => {
                const flatIndex = suggestions.indexOf(item);
                const isActive = flatIndex === highlightedIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setHighlightedIdx(flatIndex)}
                    onClick={() => chooseSuggestion(item)}
                    className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-sm transition-colors cursor-pointer ${
                      isActive ? 'bg-slate-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 text-slate-800 truncate">
                      <Hash className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                      <span className="truncate">
                        {renderHighlighted(item.label)}
                      </span>
                    </span>
                    <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0 ml-3">
                      {item.count} {item.count === 1 ? 'member' : 'members'}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {keywordItems.length > 0 && clientItems.length > 0 && (
            <div className="border-t border-slate-100" />
          )}

          {clientItems.length > 0 && (
            <div className="py-1.5">
              <div className="px-3.5 py-1 text-[11px] font-medium text-slate-400">
                {query.trim() ? 'Matching Clients' : 'Recent Members'}
              </div>
              {clientItems.map((item) => {
                const flatIndex = suggestions.indexOf(item);
                const isActive = flatIndex === highlightedIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={isActive}
                    onMouseEnter={() => setHighlightedIdx(flatIndex)}
                    onClick={() => chooseSuggestion(item)}
                    className={`w-full px-3.5 py-2 flex items-center justify-between text-left text-sm transition-colors cursor-pointer ${
                      isActive ? 'bg-slate-50' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-900 font-medium truncate">
                        {renderHighlighted(item.label)}
                      </span>
                    </span>
                    {item.sublabel && (
                      <span className="text-xs font-mono text-slate-400 tabular-nums truncate ml-3 max-w-[200px]">
                        {item.sublabel}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
