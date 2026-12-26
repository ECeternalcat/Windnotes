/*
This file is part of the Notesnook project (https://notesnook.com/)

Copyright (C) 2023 Streetwriters (Private) Limited

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import type { IndexEntry, ScoredEntry } from "./types";

const BASE64_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Map<string, number>(
  Array.from(BASE64_ALPHABET).map((char, index) => [char, index])
);

export function cosineSimilarity(a: number[] | Float32Array, b: number[] | Float32Array): number {
  const length = Math.min(a.length, b.length);
  if (!length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export function topK<T extends { vector: number[] | Float32Array }>(
  query: number[] | Float32Array,
  items: T[],
  k: number,
  minScore = -1
): Array<{ item: T; score: number }> {
  return items
    .map((item) => ({ item, score: cosineSimilarity(query, item.vector) }))
    .filter((result) => result.score >= minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(0, k));
}

/** Encodes a Float32 vector as base64 (little endian) for compact storage. */
export function encodeVector(vector: number[] | Float32Array): string {
  const bytes = new Uint8Array(vector.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < vector.length; i++) view.setFloat32(i * 4, vector[i], true);
  let result = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    result += BASE64_ALPHABET[b0 >> 2];
    result += BASE64_ALPHABET[((b0 & 3) << 4) | (b1 === undefined ? 0 : b1 >> 4)];
    result += b1 === undefined ? "=" : BASE64_ALPHABET[((b1 & 15) << 2) | (b2 === undefined ? 0 : b2 >> 6)];
    result += b2 === undefined ? "=" : BASE64_ALPHABET[b2 & 63];
  }
  return result;
}

export function decodeVector(base64: string): number[] {
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, "");
  const length = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_LOOKUP.get(clean[i]) ?? 0;
    const c1 = BASE64_LOOKUP.get(clean[i + 1]) ?? 0;
    const c2 = BASE64_LOOKUP.get(clean[i + 2]);
    const c3 = BASE64_LOOKUP.get(clean[i + 3]);
    bytes[offset++] = (c0 << 2) | (c1 >> 4);
    if (c2 === undefined) break;
    bytes[offset++] = ((c1 & 15) << 4) | (c2 >> 2);
    if (c3 === undefined) break;
    bytes[offset++] = ((c2 & 3) << 6) | c3;
  }
  const view = new DataView(bytes.buffer, 0, offset - (offset % 4));
  const result: number[] = [];
  for (let i = 0; i + 4 <= view.byteLength; i += 4) result.push(view.getFloat32(i, true));
  return result;
}

export type SearchOptions = {
  k?: number;
  minScore?: number;
  filter?: (entry: IndexEntry) => boolean;
};

/** In-memory vector index over decoded entries. */
export class VectorIndex {
  readonly entries: IndexEntry[];
  private readonly vectors = new Map<string, Float32Array>();

  constructor(entries: IndexEntry[] = []) {
    this.entries = entries;
    for (const entry of entries) this.vectors.set(entry.id, Float32Array.from(decodeVector(entry.vector)));
  }

  get size() {
    return this.entries.length;
  }

  /** Returns a new index with all entries of the given note replaced. */
  withNoteEntries(noteId: string, entries: IndexEntry[]): VectorIndex {
    return new VectorIndex([...this.entries.filter((entry) => entry.noteId !== noteId), ...entries]);
  }

  /** Returns a new index without the entries of the given note. */
  withoutNote(noteId: string): VectorIndex {
    return this.entries.some((entry) => entry.noteId === noteId)
      ? new VectorIndex(this.entries.filter((entry) => entry.noteId !== noteId))
      : this;
  }

  search(query: number[] | Float32Array, options: SearchOptions = {}): ScoredEntry[] {
    const { k = 8, minScore = 0.2, filter } = options;
    const candidates = filter ? this.entries.filter(filter) : this.entries;
    return topK(
      query,
      candidates.map((entry) => ({ entry, vector: this.vectors.get(entry.id) || new Float32Array(0) })),
      k,
      minScore
    ).map((result) => ({ entry: result.item.entry, score: result.score }));
  }
}

export function groupByNote(results: ScoredEntry[]): Map<string, ScoredEntry[]> {
  const grouped = new Map<string, ScoredEntry[]>();
  for (const result of results) {
    const list = grouped.get(result.entry.noteId) || [];
    list.push(result);
    grouped.set(result.entry.noteId, list);
  }
  return grouped;
}
