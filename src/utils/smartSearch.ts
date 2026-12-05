import type {
  ClientRecord,
  RankedClient,
  SearchSuggestion,
} from '../types/client';

// Phonetic cross-script map so queries in Hindi (e.g. 'ए') or English (e.g. 'a')
// smartly bridge matching keywords across both scripts like modern search engines.
const DEVANAGARI_TO_LATIN: Record<string, string> = {
  अ: 'a',
  आ: 'aa',
  इ: 'i',
  ई: 'ee',
  उ: 'u',
  ऊ: 'oo',
  ए: 'a',
  ऐ: 'ai',
  ओ: 'o',
  औ: 'au',
  क: 'k',
  ख: 'kh',
  ग: 'g',
  घ: 'gh',
  च: 'ch',
  छ: 'chh',
  ज: 'j',
  झ: 'jh',
  ट: 't',
  ठ: 'th',
  ड: 'd',
  ढ: 'dh',
  त: 't',
  थ: 'th',
  द: 'd',
  ध: 'dh',
  न: 'n',
  प: 'p',
  फ: 'f',
  ब: 'b',
  भ: 'bh',
  म: 'm',
  य: 'y',
  र: 'r',
  ल: 'l',
  व: 'v',
  श: 'sh',
  ष: 'sh',
  स: 's',
  ह: 'h',
  'ा': 'a',
  'ि': 'i',
  'ी': 'ee',
  'ु': 'u',
  'ू': 'oo',
  'े': 'e',
  'ै': 'ai',
  'ो': 'o',
  'ौ': 'au',
  'ं': 'n',
};

function normalizeText(value: string): string {
  return value.trim().toLowerCase().normalize('NFKC');
}

function toPhoneticLatin(value: string): string {
  const norm = normalizeText(value);
  let out = '';
  for (const ch of norm) {
    out += DEVANAGARI_TO_LATIN[ch] ?? ch;
  }
  return out;
}

function isSubsequence(needle: string, haystack: string): boolean {
  if (!needle) return true;
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j++) {
    if (haystack[j] === needle[i]) i++;
  }
  return i === needle.length;
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= b.length; j++) {
      prev[j] = curr[j];
    }
  }
  return prev[b.length];
}

export function scoreFieldMatch(target: string, rawQuery: string): number {
  const q = normalizeText(rawQuery);
  const t = normalizeText(target);
  if (!q || !t) return 0;

  // 1. Direct exact / prefix / word-boundary / substring scoring
  if (t === q) return 1000;
  if (t.startsWith(q)) return 820 - Math.min(t.length - q.length, 40);

  const words = t.split(/[\s,._\-/|]+/).filter(Boolean);
  for (const word of words) {
    if (word === q) return 760;
    if (word.startsWith(q)) return 680;
  }

  const subIndex = t.indexOf(q);
  if (subIndex !== -1) {
    return 520 - Math.min(subIndex * 2, 100);
  }

  // 2. Cross-script phonetic matching (e.g. searching 'ए' matches 'a...' or 'e...')
  const pq = toPhoneticLatin(q);
  const pt = toPhoneticLatin(t);
  if (pq && pt) {
    if (pt === pq) return 640;
    if (pt.startsWith(pq)) return 560;
    const pWords = pt.split(/[\s,._\-/|]+/).filter(Boolean);
    for (const pw of pWords) {
      if (pw.startsWith(pq)) return 490;
    }
    if (pt.includes(pq)) return 390;
  }

  // 3. YouTube-style fuzzy subsequence matching (for 2+ chars)
  if (q.length >= 2 && isSubsequence(q, t)) {
    return 300;
  }
  if (pq.length >= 2 && isSubsequence(pq, pt)) {
    return 250;
  }

  // 4. Typo-tolerant edit distance on words (for 3+ chars)
  if (q.length >= 3) {
    const maxDist = q.length >= 6 ? 2 : 1;
    for (const word of words) {
      if (Math.abs(word.length - q.length) <= maxDist) {
        const dist = levenshteinDistance(q, word);
        if (dist <= maxDist) {
          return 220 - dist * 50;
        }
      }
      if (word.length > q.length) {
        const prefixSlice = word.slice(0, q.length);
        const dist = levenshteinDistance(q, prefixSlice);
        if (dist <= 1) {
          return 190;
        }
      }
    }
  }

  return 0;
}

export function rankClients(
  clients: ClientRecord[],
  searchQuery: string,
  activeKeyword: string | null
): RankedClient[] {
  const q = searchQuery.trim();
  const kwFilter = activeKeyword ? normalizeText(activeKeyword) : null;

  const results: RankedClient[] = [];

  for (const client of clients) {
    // Apply exact keyword filter first if selected
    if (
      kwFilter &&
      !client.keywords.some((k) => normalizeText(k) === kwFilter)
    ) {
      continue;
    }

    if (!q) {
      results.push({
        client,
        score: 0,
        matchedKeywords: [],
        matchedFields: [],
      });
      continue;
    }

    // Multi-token query support (every token must score > 0 across the client's fields,
    // or full query scores strongly)
    const tokens = q.split(/\s+/).filter(Boolean);
    let totalScore = 0;
    const matchedKeywords = new Set<string>();
    const matchedFields = new Set<'keyword' | 'name' | 'phone' | 'bio'>();

    let allTokensMatched = true;

    for (const token of tokens) {
      let tokenBest = 0;

      for (const kw of client.keywords) {
        const s = scoreFieldMatch(kw, token) * 1.35;
        if (s > 0) {
          matchedKeywords.add(kw);
          matchedFields.add('keyword');
          if (s > tokenBest) tokenBest = s;
        }
      }

      const nameScore = scoreFieldMatch(client.name, token) * 1.15;
      if (nameScore > 0) {
        matchedFields.add('name');
        if (nameScore > tokenBest) tokenBest = nameScore;
      }

      const phoneScore = scoreFieldMatch(client.phone, token);
      if (phoneScore > 0) {
        matchedFields.add('phone');
        if (phoneScore > tokenBest) tokenBest = phoneScore;
      }

      const bioScore = scoreFieldMatch(client.bio, token) * 0.85;
      if (bioScore > 0) {
        matchedFields.add('bio');
        if (bioScore > tokenBest) tokenBest = bioScore;
      }

      if (tokenBest === 0) {
        allTokensMatched = false;
        break;
      }
      totalScore += tokenBest;
    }

    if (allTokensMatched && totalScore > 0) {
      results.push({
        client,
        score: totalScore,
        matchedKeywords: Array.from(matchedKeywords),
        matchedFields: Array.from(matchedFields),
      });
    }
  }

  // Keep newest-first order when no search query, or sort by relevance then newest-first
  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.client.createdAtMs - a.client.createdAtMs;
  });

  return results;
}

export function buildAutocompleteSuggestions(
  clients: ClientRecord[],
  query: string
): SearchSuggestion[] {
  const q = query.trim();
  const keywordCounts = new Map<string, { display: string; count: number }>();

  for (const client of clients) {
    for (const kw of client.keywords) {
      const norm = normalizeText(kw);
      const existing = keywordCounts.get(norm);
      if (existing) {
        existing.count += 1;
      } else {
        keywordCounts.set(norm, { display: kw, count: 1 });
      }
    }
  }

  // When query is empty and search is focused, show popular keywords + recent clients
  if (!q) {
    const popularKeywords: SearchSuggestion[] = Array.from(
      keywordCounts.entries()
    )
      .sort((a, b) => b[1].count - a[1].count)
      .slice(0, 5)
      .map(([norm, info]) => ({
        id: `kw-${norm}`,
        type: 'keyword',
        label: info.display,
        count: info.count,
        score: info.count,
      }));

    const recentClients: SearchSuggestion[] = clients
      .slice(0, 4)
      .map((c) => ({
        id: `cl-${c.id}`,
        type: 'client',
        label: c.name,
        sublabel: c.phone,
        clientId: c.id,
        score: 1,
      }));

    return [...popularKeywords, ...recentClients];
  }

  const kwSuggestions: SearchSuggestion[] = [];
  for (const [norm, info] of keywordCounts.entries()) {
    const s = scoreFieldMatch(info.display, q);
    if (s > 0) {
      kwSuggestions.push({
        id: `kw-${norm}`,
        type: 'keyword',
        label: info.display,
        count: info.count,
        score: s + info.count * 5,
      });
    }
  }
  kwSuggestions.sort((a, b) => b.score - a.score);

  const clientSuggestions: SearchSuggestion[] = [];
  for (const client of clients) {
    const nameScore = scoreFieldMatch(client.name, q) * 1.1;
    const phoneScore = scoreFieldMatch(client.phone, q);
    const bestKw = client.keywords
      .map((k) => ({ k, s: scoreFieldMatch(k, q) }))
      .sort((a, b) => b.s - a.s)[0];
    const kwScore = bestKw ? bestKw.s * 1.05 : 0;
    const bestScore = Math.max(nameScore, phoneScore, kwScore);

    if (bestScore > 0) {
      const subParts = [client.phone];
      if (bestKw && bestKw.s > 0) {
        subParts.push(`Keyword: ${bestKw.k}`);
      }
      clientSuggestions.push({
        id: `cl-${client.id}`,
        type: 'client',
        label: client.name,
        sublabel: subParts.join(' · '),
        clientId: client.id,
        score: bestScore,
      });
    }
  }
  clientSuggestions.sort((a, b) => b.score - a.score);

  return [
    ...kwSuggestions.slice(0, 5),
    ...clientSuggestions.slice(0, 5),
  ];
}

export function getHighlightSegments(
  text: string,
  query: string
): Array<{ text: string; match: boolean }> {
  const q = query.trim();
  if (!q) return [{ text, match: false }];

  const tokens = q
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  if (!tokens.length) return [{ text, match: false }];

  try {
    const regex = new RegExp(`(${tokens.join('|')})`, 'gi');
    const parts = text.split(regex);
    if (parts.length <= 1) {
      return [{ text, match: false }];
    }
    return parts
      .filter((p) => p.length > 0)
      .map((part) => ({
        text: part,
        match: tokens.some((tk) => new RegExp(`^${tk}$`, 'i').test(part)),
      }));
  } catch {
    return [{ text, match: false }];
  }
}

export function getKeywordIndex(
  clients: ClientRecord[]
): Array<{ keyword: string; count: number }> {
  const map = new Map<string, { keyword: string; count: number }>();
  for (const client of clients) {
    for (const kw of client.keywords) {
      const norm = normalizeText(kw);
      const entry = map.get(norm);
      if (entry) {
        entry.count += 1;
      } else {
        map.set(norm, { keyword: kw, count: 1 });
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.keyword.localeCompare(b.keyword);
  });
}
