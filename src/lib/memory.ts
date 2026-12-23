/** Shared, pure memory logic used by the server routes and the browser. */

export const MEMORY_CATEGORIES = [
  { id: "profile", name: "About you" },
  { id: "preference", name: "Preferences" },
  { id: "project", name: "Projects & goals" },
  { id: "other", name: "Other" },
] as const;

export type MemoryCategory = (typeof MEMORY_CATEGORIES)[number]["id"];

export function isMemoryCategory(value: unknown): value is MemoryCategory {
  return MEMORY_CATEGORIES.some((category) => category.id === value);
}

export interface Memory {
  id: string;
  content: string;
  category: MemoryCategory;
  source: "manual" | "auto";
  createdAt: string;
  updatedAt: string;
}

export const MEMORY_LIMITS = {
  maxLength: 500,
  maxStored: 300,
  maxInPrompt: 20,
  maxPromptChars: 3_000,
} as const;

const TURKISH_FOLD: Record<string, string> = {
  ç: "c",
  ğ: "g",
  ı: "i",
  ö: "o",
  ş: "s",
  ü: "u",
};

export function normalizeForMatch(text: string): string {
  return text
    .toLocaleLowerCase("tr")
    .replace(/[çğıöşü]/g, (letter) => TURKISH_FOLD[letter] ?? letter)
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const STOPWORDS = new Set(
  (
    "the and for are but not you your with this that from have has was were will what when where " +
    "which who how why can could would should about into over just like some than then them they " +
    "there their our out its it's also very much more most any all get got does did been being " +
    "bir ve ile icin ama gibi daha cok olan olarak bu su o ben sen biz siz onlar ne nasil neden " +
    "nerede hangi kim mi mu var yok degil gore kadar sonra once her hem diye bana beni benim"
  ).split(" "),
);

/** Word stems for fuzzy matching; a 5-letter prefix tolerates Turkish and English suffixes. */
export function memoryTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const word of normalizeForMatch(text).split(" ")) {
    if (word.length < 3 || STOPWORDS.has(word)) continue;
    tokens.add(word.slice(0, 5));
  }
  return tokens;
}

export interface RankableMemory {
  content: string;
  category: string;
  updatedAt?: string;
}

/**
 * Choose the memories to include with a request: profile facts first, then those that share
 * words with the conversation, then the most recent, within a fixed size budget.
 */
export function selectRelevantMemories<T extends RankableMemory>(
  memories: T[],
  query: string,
  limits: { max: number; maxChars: number } = {
    max: MEMORY_LIMITS.maxInPrompt,
    maxChars: MEMORY_LIMITS.maxPromptChars,
  },
): T[] {
  const byRecency = [...memories].sort((a, b) =>
    (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""),
  );
  const queryTokens = memoryTokens(query);
  const scored = byRecency.map((memory, index) => {
    let overlap = 0;
    for (const token of memoryTokens(memory.content)) if (queryTokens.has(token)) overlap += 1;
    return { memory, overlap, index };
  });

  const ordered = [
    ...scored.filter((item) => item.memory.category === "profile"),
    ...scored
      .filter((item) => item.memory.category !== "profile" && item.overlap > 0)
      .sort((a, b) => b.overlap - a.overlap || a.index - b.index),
    ...scored.filter((item) => item.memory.category !== "profile" && item.overlap === 0),
  ];

  const selected: T[] = [];
  let chars = 0;
  for (const { memory } of ordered) {
    if (selected.length >= limits.max) break;
    if (chars + memory.content.length > limits.maxChars) continue;
    chars += memory.content.length;
    selected.push(memory);
  }
  return selected;
}

const SENSITIVE_PATTERNS: RegExp[] = [
  /\b(?:password|passcode|passwd|pin code)\b/i,
  // \b is ASCII-only in JavaScript, so Turkish words use Unicode letter boundaries.
  /(?<!\p{L})(?:şifre|sifre|parola)\p{L}*/iu,
  /\b(?:sk|pk|rk)-[A-Za-z0-9_-]{16,}/, // API keys
  /\b[A-Za-z0-9_-]{32,}\b/, // long secret-looking tokens
  /\b(?:\d[ -]?){13,19}\b/, // payment card numbers
  /\bTR\d{2}(?:\s?\d{4}){5}\s?\d{2}\b/i, // Turkish IBAN
  /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/, // other IBANs
  /\b[1-9]\d{10}\b/, // Turkish national ID numbers
  /\b\d{3}-\d{2}-\d{4}\b/, // US social security numbers
  /\bcvv\b|\bcvc\b/i,
];

/** True when text looks like a secret, credential or financial/identity number. */
export function looksSensitive(text: string): boolean {
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(text));
}

export function isDuplicateMemory(content: string, existing: { content: string }[]): boolean {
  const normalized = normalizeForMatch(content);
  const tokens = memoryTokens(content);
  return existing.some((memory) => {
    if (normalizeForMatch(memory.content) === normalized) return true;
    const other = memoryTokens(memory.content);
    if (!tokens.size || !other.size) return false;
    let shared = 0;
    for (const token of tokens) if (other.has(token)) shared += 1;
    return shared / (tokens.size + other.size - shared) >= 0.8;
  });
}

const FIRST_PERSON =
  /\b(i|i'm|im|i've|i'd|my|mine|me|we|our|remember|forget|call me)\b|\b(ben|benim|bana|beni|bizim|adım|adim|hatırla|hatirla|unutma)\b|\p{L}{2,}(ıyorum|iyorum|uyorum|üyorum|yorum|ım|im|um|üm|ımdır|imdir)\b/iu;

/** Cheap check before asking a model to extract memories, to keep API costs low. */
export function shouldExtractMemory(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 12) return false;
  if (/```/.test(trimmed) && trimmed.length > 400) return false;
  return FIRST_PERSON.test(trimmed);
}

export interface MemoryRow {
  id: string;
  content: string;
  category: string;
  source: string;
  created_at: string;
  updated_at: string;
}

export const MEMORY_COLUMNS = "id, content, category, source, created_at, updated_at";

export function memoryFromRow(row: MemoryRow): Memory {
  return {
    id: row.id,
    content: row.content,
    category: isMemoryCategory(row.category) ? row.category : "other",
    source: row.source === "auto" ? "auto" : "manual",
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** True when the optional memory/preferences tables have not been created yet. */
export function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST205" ||
    error.code === "42P01" ||
    /could not find the table|does not exist|schema cache/i.test(error.message ?? "")
  );
}

/** Parse the model's answer into safe, new, well-formed memories. */
export function parseExtractedMemories(
  text: string,
  existing: { content: string }[],
): { content: string; category: MemoryCategory }[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return [];
  }
  const items = (parsed as { memories?: unknown }).memories;
  if (!Array.isArray(items)) return [];
  const accepted: { content: string; category: MemoryCategory }[] = [];
  for (const item of items.slice(0, 8)) {
    if (accepted.length >= 3) break;
    const { content, category } = (item ?? {}) as { content?: unknown; category?: unknown };
    if (typeof content !== "string") continue;
    const trimmed = content.replace(/\s+/g, " ").trim();
    if (trimmed.length < 3 || trimmed.length > MEMORY_LIMITS.maxLength) continue;
    if (looksSensitive(trimmed)) continue;
    if (isDuplicateMemory(trimmed, [...existing, ...accepted])) continue;
    accepted.push({ content: trimmed, category: isMemoryCategory(category) ? category : "other" });
  }
  return accepted;
}
