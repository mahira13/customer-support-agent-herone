// Which parts of the draft did the compliance check delete?
// The final reply may only DELETE words from the draft (lib/compliance.ts enforces that),
// so we walk both texts word by word and mark every draft word that is missing in the final reply.
// Pure, used by the dashboard.

export type Segment = { text: string; removed: boolean };

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The draft split into kept and removed runs. Empty final reply (blocked) = everything removed.
 *  Tries whole sentences first (the check usually deletes sentences), then single words. */
export function removedSegments(draft: string, final: string): Segment[] {
  return bySentence(draft, final) ?? byWord(draft, final);
}

const words = (s: string) => s.split(/\s+/).map(norm).filter(Boolean);

function bySentence(draft: string, final: string): Segment[] | null {
  // Odd indexes are the separators (captured), even indexes the sentences.
  const parts = draft.split(/((?<=[.!?;:,])\s+|\s*\n\s*)/);
  const fin = words(final);
  let j = 0;
  const removed = parts.map((part, i) => {
    if (i % 2) return null;
    const w = words(part);
    if (!w.length) return false;
    if (w.every((x, k) => fin[j + k] === x)) {
      j += w.length;
      return false;
    }
    return true;
  });
  if (j !== fin.length) return null;
  return merge(parts, removed);
}

function merge(parts: string[], marks: (boolean | null)[]): Segment[] {
  const out: Segment[] = [];
  parts.forEach((w, i) => {
    const removed = marks[i] ?? Boolean(marks[i - 1] && marks[i + 1]);
    const last = out[out.length - 1];
    if (last && last.removed === removed) last.text += w;
    else out.push({ text: w, removed });
  });
  return out;
}

function byWord(draft: string, final: string): Segment[] {
  const words = draft.split(/(\s+)/); // keep whitespace as its own items
  const finalWords = final.split(/\s+/).map(norm).filter(Boolean);
  let j = 0;
  const marks = words.map((w) => {
    if (!w.trim()) return null; // whitespace: decided by its neighbours
    const n = norm(w);
    if (!n) return j >= finalWords.length; // pure punctuation token
    if (j < finalWords.length && finalWords[j] === n) {
      j++;
      return false;
    }
    return true;
  });
  // If the final text is not a word-subsequence of the draft, we cannot say what was removed.
  if (j < finalWords.length) return [{ text: draft, removed: false }];

  return merge(words, marks);
}

/** Only the removed runs, trimmed. */
export function removedParts(draft: string, final: string): string[] {
  return removedSegments(draft, final)
    .filter((s) => s.removed)
    .map((s) => s.text.trim())
    .filter(Boolean);
}
