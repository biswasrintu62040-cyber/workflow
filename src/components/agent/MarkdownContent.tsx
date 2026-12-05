import { Fragment, useState, type ReactNode } from 'react';
import { Check, Copy } from 'lucide-react';

function renderInlineMarkdown(text: string): ReactNode[] {
  const tokens: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push(
        <Fragment key={keyIdx++}>{text.slice(lastIndex, match.index)}</Fragment>
      );
    }
    const raw = match[0];
    if (raw.startsWith('**') && raw.endsWith('**')) {
      tokens.push(
        <strong key={keyIdx++} className="font-semibold text-slate-900">
          {raw.slice(2, -2)}
        </strong>
      );
    } else if (raw.startsWith('`') && raw.endsWith('`')) {
      tokens.push(
        <code
          key={keyIdx++}
          className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[12px]"
        >
          {raw.slice(1, -1)}
        </code>
      );
    } else if (raw.startsWith('*') && raw.endsWith('*')) {
      tokens.push(
        <em key={keyIdx++} className="italic">
          {raw.slice(1, -1)}
        </em>
      );
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push(<Fragment key={keyIdx++}>{text.slice(lastIndex)}</Fragment>);
  }

  return tokens;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="my-2.5 rounded-xl border border-slate-200 bg-slate-900 text-slate-100 overflow-hidden">
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-slate-800/80 border-b border-slate-700/80 text-[11px] text-slate-300">
        <span className="font-mono">{language || 'code'}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 text-slate-300 hover:text-white transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs font-mono leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownContent({ content }: { content: string }) {
  const segments = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-800 break-words">
      {segments.map((seg, segIdx) => {
        if (seg.startsWith('```') && seg.endsWith('```')) {
          const inner = seg.slice(3, -3);
          const firstNewline = inner.indexOf('\n');
          const language =
            firstNewline !== -1 ? inner.slice(0, firstNewline).trim() : '';
          const code =
            firstNewline !== -1 ? inner.slice(firstNewline + 1) : inner;
          return (
            <CodeBlock key={segIdx} language={language} code={code.trimEnd()} />
          );
        }

        const lines = seg.split('\n');
        const blocks: ReactNode[] = [];
        let i = 0;

        while (i < lines.length) {
          const line = lines[i];
          const trimmed = line.trim();

          if (!trimmed) {
            i++;
            continue;
          }

          // Markdown table detection
          if (
            trimmed.startsWith('|') &&
            i + 1 < lines.length &&
            /^\|[\s:|-]+\|?$/.test(lines[i + 1].trim())
          ) {
            const parseCells = (row: string) =>
              row
                .trim()
                .replace(/^\|/, '')
                .replace(/\|$/, '')
                .split('|')
                .map((c) => c.trim());
            const headers = parseCells(trimmed);
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && lines[i].trim().startsWith('|')) {
              rows.push(parseCells(lines[i]));
              i++;
            }
            blocks.push(
              <div
                key={`tbl-${i}`}
                className="my-2 overflow-x-auto border border-slate-200 rounded-xl"
              >
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      {headers.map((h, hIdx) => (
                        <th key={hIdx} className="px-3 py-2 font-semibold">
                          {renderInlineMarkdown(h)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rows.map((r, rIdx) => (
                      <tr key={rIdx} className="hover:bg-slate-50/70">
                        {r.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className="px-3 py-2 text-slate-700 tabular-nums"
                          >
                            {renderInlineMarkdown(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
            continue;
          }

          // Headings
          const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
          if (headingMatch) {
            const level = headingMatch[1].length;
            const headingText = headingMatch[2];
            blocks.push(
              <div
                key={`h-${i}`}
                className={
                  level === 1
                    ? 'text-base font-bold text-slate-900 pt-1'
                    : level === 2
                      ? 'text-[15px] font-bold text-slate-900 pt-1'
                      : 'text-sm font-semibold text-slate-900 pt-0.5'
                }
              >
                {renderInlineMarkdown(headingText)}
              </div>
            );
            i++;
            continue;
          }

          // Unordered list
          if (/^[-*•]\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
              i++;
            }
            blocks.push(
              <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1">
                {items.map((item, idx) => (
                  <li key={idx}>{renderInlineMarkdown(item)}</li>
                ))}
              </ul>
            );
            continue;
          }

          // Ordered list
          if (/^\d+\.\s+/.test(trimmed)) {
            const items: string[] = [];
            while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
              items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
              i++;
            }
            blocks.push(
              <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1">
                {items.map((item, idx) => (
                  <li key={idx}>{renderInlineMarkdown(item)}</li>
                ))}
              </ol>
            );
            continue;
          }

          // Regular paragraph
          const paraLines: string[] = [trimmed];
          i++;
          while (
            i < lines.length &&
            lines[i].trim() !== '' &&
            !/^(#{1,3}\s+|[-*•]\s+|\d+\.\s+|\|)/.test(lines[i].trim())
          ) {
            paraLines.push(lines[i].trim());
            i++;
          }
          blocks.push(
            <p key={`p-${i}`} className="leading-relaxed">
              {renderInlineMarkdown(paraLines.join(' '))}
            </p>
          );
        }

        return <Fragment key={segIdx}>{blocks}</Fragment>;
      })}
    </div>
  );
}
