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

import {
  chunkBlocks,
  encodeVector,
  VectorIndex,
  type BlockInput,
  type IndexEntry,
  type ScoredEntry
} from "@windnotes/ai";
import { getContentFromData, type Note } from "@notesnook/core";
import { db } from "../../common/db";

/**
 * Local search index for "My notes" retrieval. Entries (chunk text plus a
 * compact embedding) live in the encrypted database alongside the notes and
 * are derived data: they can be deleted or rebuilt without touching a note.
 */
const MANIFEST_KEY = "windnotes.ai.index.manifest";
const noteKey = (noteId: string) => `windnotes.ai.index.note.${noteId}`;

type ManifestEntry = { hash: string; model: string; chunks: number };
type Manifest = Record<string, ManifestEntry>;
type StoredNoteIndex = { hash: string; model: string; entries: IndexEntry[] };
type State = { manifest: Manifest; index: VectorIndex; loaded: boolean };

export type EmbeddingSource = {
  model: string;
  embed(input: string[], signal?: AbortSignal): Promise<number[][]>;
};

export type IndexStats = { notes: number; chunks: number; model?: string };

let state: State | undefined;

function emptyManifest(value: unknown): Manifest {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Manifest)
    : {};
}

async function getState(): Promise<State> {
  if (state?.loaded) return state;
  const manifest = emptyManifest(
    state?.manifest ?? (await db.config().getItem(MANIFEST_KEY))
  );
  const entries: IndexEntry[] = [];
  for (const noteId of Object.keys(manifest)) {
    const stored = (await db.config().getItem(noteKey(noteId))) as
      | StoredNoteIndex
      | undefined;
    if (!stored || !Array.isArray(stored.entries)) continue;
    entries.push(
      ...stored.entries.filter(
        (entry) =>
          entry &&
          typeof entry.id === "string" &&
          entry.noteId === noteId &&
          entry.chunk &&
          typeof entry.chunk.text === "string" &&
          typeof entry.vector === "string"
      )
    );
  }
  state = { manifest, index: new VectorIndex(entries), loaded: true };
  return state;
}

async function persistManifest(manifest: Manifest) {
  await db.config().setItem(MANIFEST_KEY, manifest);
}

/** Extracts the text blocks of a note, or undefined when it has no readable text. */
async function blocksOf(note: Note): Promise<BlockInput[] | undefined> {
  if (!note || note.type !== "note") return undefined;
  if (await db.vaults.itemExists(note)) return undefined;
  if (!note.contentId) return undefined;
  const content = await db.content.get(note.contentId);
  if (!content || typeof content.data !== "string" || !content.data.trim())
    return undefined;
  const handler = await getContentFromData(content.type, content.data);
  return handler.extract("blocks").blocks;
}

async function hashBlocks(blocks: BlockInput[]): Promise<string> {
  const data = new TextEncoder().encode(
    JSON.stringify(blocks.map((block) => [block.id, block.type, block.content]))
  );
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function replaceEntries(
  noteId: string,
  entries: IndexEntry[],
  entry?: ManifestEntry
) {
  const current = await getState();
  const manifest = { ...current.manifest };
  if (entry) manifest[noteId] = entry;
  else delete manifest[noteId];
  await persistManifest(manifest);
  state = {
    manifest,
    index: entry
      ? current.index.withNoteEntries(noteId, entries)
      : current.index.withoutNote(noteId),
    loaded: true
  };
}

/**
 * Brings the index entry of a note in sync with its current content. Notes
 * that are excluded, locked, empty or unchanged are skipped or removed.
 */
export async function indexNote(
  note: Note,
  embedding: EmbeddingSource,
  isExcluded: (noteId: string) => boolean | Promise<boolean>,
  signal?: AbortSignal
): Promise<"unchanged" | "indexed" | "skipped"> {
  if (!note) return "skipped";
  if (await isExcluded(note.id)) {
    await removeFromIndex(note.id);
    return "skipped";
  }
  const blocks = await blocksOf(note);
  const chunks = blocks ? chunkBlocks(blocks) : [];
  if (!chunks.length) {
    await removeFromIndex(note.id);
    return "skipped";
  }
  const hash = await hashBlocks(blocks as BlockInput[]);
  const { manifest } = await getState();
  const existing = manifest[note.id];
  if (existing?.hash === hash && existing.model === embedding.model)
    return "unchanged";

  const vectors = await embedding.embed(
    chunks.map((chunk) => chunk.text),
    signal
  );
  const entries: IndexEntry[] = chunks.map((chunk, position) => ({
    id: `${note.id}:${chunk.id}`,
    noteId: note.id,
    chunk,
    vector: encodeVector(vectors[position])
  }));
  const stored: StoredNoteIndex = { hash, model: embedding.model, entries };
  await db.config().setItem(noteKey(note.id), stored);
  await replaceEntries(note.id, entries, {
    hash,
    model: embedding.model,
    chunks: entries.length
  });
  return "indexed";
}

export async function removeFromIndex(noteId: string) {
  if (!noteId) return;
  const { manifest } = await getState();
  if (!manifest[noteId]) return;
  await db.config().removeItem(noteKey(noteId));
  await replaceEntries(noteId, []);
}

/** Indexes notes that are not in the manifest yet. */
export async function indexNewNotes(
  embedding: EmbeddingSource,
  isExcluded: (noteId: string) => boolean | Promise<boolean>,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<number> {
  const { manifest } = await getState();
  const notes = await db.notes.all.items();
  const missing = notes.filter((note) => !manifest[note.id]);
  let indexed = 0;
  let done = 0;
  for (const note of missing) {
    if (signal?.aborted) break;
    if (
      (await indexNote(note, embedding, isExcluded, signal)) === "indexed"
    )
      indexed++;
    done++;
    onProgress?.(done, missing.length);
  }
  return indexed;
}

/** Indexes every readable, non-excluded note. Returns how many were updated. */
export async function updateIndex(
  embedding: EmbeddingSource,
  isExcluded: (noteId: string) => boolean | Promise<boolean>,
  onProgress?: (done: number, total: number) => void,
  signal?: AbortSignal
): Promise<{ indexed: number; total: number }> {
  const notes = await db.notes.all.items();
  let indexed = 0;
  let done = 0;
  for (const note of notes) {
    if (signal?.aborted) break;
    if ((await indexNote(note, embedding, isExcluded, signal)) === "indexed")
      indexed++;
    done++;
    onProgress?.(done, notes.length);
  }
  const alive = new Set(notes.map((note) => note.id));
  for (const noteId of Object.keys((await getState()).manifest)) {
    if (!alive.has(noteId)) await removeFromIndex(noteId);
  }
  return { indexed, total: notes.length };
}

export async function searchIndex(
  query: number[],
  options: { k?: number; minScore?: number; filter?: (entry: IndexEntry) => boolean }
): Promise<ScoredEntry[]> {
  const { index } = await getState();
  return index.search(query, options);
}

export async function getIndexStats(): Promise<IndexStats> {
  const entries = Object.values((await getState()).manifest);
  return {
    notes: entries.length,
    chunks: entries.reduce((sum, entry) => sum + (entry.chunks || 0), 0),
    model: entries[0]?.model
  };
}

/** Removes every derived index entry. Original notes are untouched. */
export async function clearIndex() {
  const { manifest } = await getState();
  for (const noteId of Object.keys(manifest)) {
    await db.config().removeItem(noteKey(noteId));
  }
  await db.config().removeItem(MANIFEST_KEY);
  state = { manifest: {}, index: new VectorIndex(), loaded: true };
}
