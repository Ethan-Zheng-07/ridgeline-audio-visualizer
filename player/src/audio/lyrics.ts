import type { LyricLine } from '../types/audio';

const TIME_TAG_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const META_TAG_RE = /^\[(ti|ar|al|by|offset|re|ve):/i;

function parseRawLrc(raw: string): Array<{ time: number; text: string }> {
  if (!raw || !raw.trim()) return [];
  const entries: Array<{ time: number; text: string }> = [];
  const lines = raw.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || META_TAG_RE.test(trimmed)) continue;

    TIME_TAG_RE.lastIndex = 0;
    const times: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG_RE.exec(trimmed)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] || '0';
      const frac =
        fracRaw.length === 1
          ? Number(fracRaw) / 10
          : fracRaw.length === 2
            ? Number(fracRaw) / 100
            : Number(fracRaw) / 1000;
      times.push(min * 60 + sec + frac);
    }

    if (times.length === 0) continue;
    const text = trimmed.replace(TIME_TAG_RE, '').trim();
    if (!text) continue;

    for (const t of times) {
      entries.push({ time: t, text });
    }
  }

  entries.sort((a, b) => a.time - b.time);
  return entries;
}

/**
 * Parses standard LRC lyrics and optionally merges Chinese translation (tlyric) by nearest timestamp.
 */
export function parseLrcLyrics(lrcText: string, tlyricText?: string): LyricLine[] {
  const main = parseRawLrc(lrcText);
  if (main.length === 0) return [];

  const trans = tlyricText ? parseRawLrc(tlyricText) : [];
  if (trans.length === 0) {
    return main.map((m) => ({ time: m.time, text: m.text }));
  }

  let tIdx = 0;
  return main.map((m) => {
    while (tIdx + 1 < trans.length && trans[tIdx + 1].time <= m.time + 0.25) {
      tIdx++;
    }
    let bestTrans: string | undefined;
    for (let k = Math.max(0, tIdx - 1); k <= Math.min(trans.length - 1, tIdx + 1); k++) {
      if (Math.abs(trans[k].time - m.time) <= 0.35 && trans[k].text !== m.text) {
        bestTrans = trans[k].text;
        break;
      }
    }
    return { time: m.time, text: m.text, translation: bestTrans };
  });
}

export function getActiveLyricIndex(lines: LyricLine[], currentTime: number): number {
  if (lines.length === 0) return -1;
  const t = currentTime + 0.08;
  if (t < lines[0].time) return -1;

  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= t) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(0, hi);
}
