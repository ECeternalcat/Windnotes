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

import { estimateTokens } from "./context";
import type { BlockInput, Chunk } from "./types";

export type ChunkOptions = {
  /** Maximum tokens per chunk. Defaults to 512. */
  maxTokens?: number;
  /** Approximate overlap in tokens between split parts of a long block. */
  overlap?: number;
  /** Smallest meaningful chunk; tiny blocks are merged with neighbours. */
  minTokens?: number;
};

const SKIP_TYPES = new Set(["img", "iframe", "video", "audio"]);

function splitLongText(text: string, maxTokens: number, overlap: number): string[] {
  const sentences = text.split(/(?<=[.!?。！？])\s+/);
  const parts: string[] = [];
  let current = "";
  let currentTokens = 0;
  const flush = () => {
    if (current.trim()) parts.push(current.trim());
    current = "";
    currentTokens = 0;
  };
  for (const sentence of sentences) {
    const tokens = estimateTokens(sentence);
    if (tokens > maxTokens) {
      flush();
      // Sentence longer than the limit: split by characters with overlap.
      const step = Math.max(1, maxTokens * 4 - overlap * 4);
      for (let i = 0; i < sentence.length; i += step) {
        const piece = sentence.slice(i, i + maxTokens * 4);
        if (piece.trim()) parts.push(piece.trim());
        if (i + maxTokens * 4 >= sentence.length) break;
      }
      continue;
    }
    if (currentTokens + tokens > maxTokens) flush();
    current += `${current ? " " : ""}${sentence}`;
    currentTokens += tokens;
  }
  flush();
  return parts;
}

/**
 * Converts note blocks into chunks small enough for embeddings and retrieval.
 * Consecutive small blocks are merged up to `maxTokens`; oversized blocks are
 * split by sentence with a small overlap. Block ids are preserved so a hit can
 * be scrolled into view later.
 */
export function chunkBlocks(blocks: BlockInput[], options: ChunkOptions = {}): Chunk[] {
  const maxTokens = Math.max(64, options.maxTokens ?? 512);
  const overlap = Math.min(maxTokens / 4, Math.max(0, options.overlap ?? 64));
  const minTokens = Math.max(1, options.minTokens ?? 24);

  const chunks: Chunk[] = [];
  let pending: { blockIds: string[]; types: string[]; text: string; tokens: number } | undefined;

  const flushPending = () => {
    if (!pending) return;
    chunks.push(makeChunk(chunks.length, pending));
    pending = undefined;
  };

  for (const block of blocks) {
    const text = (block.content || "").trim();
    if (!text || SKIP_TYPES.has(block.type)) continue;
    const tokens = estimateTokens(text);
    if (tokens > maxTokens) {
      flushPending();
      const parts = splitLongText(text, maxTokens, overlap);
      parts.forEach((part) => {
        chunks.push({
          id: `${chunks.length}`,
          blockIds: [block.id],
          types: [block.type],
          text: part,
          tokens: estimateTokens(part)
        });
      });
      continue;
    }
    if (pending && pending.tokens + tokens > maxTokens) flushPending();
    if (pending) {
      pending.blockIds.push(block.id);
      pending.types.push(block.type);
      pending.text = `${pending.text}\n${text}`;
      pending.tokens += tokens;
    } else {
      pending = { blockIds: [block.id], types: [block.type], text, tokens };
    }
    if (pending.tokens >= minTokens) flushPending();
  }
  flushPending();
  return chunks;
}

function makeChunk(index: number, pending: { blockIds: string[]; types: string[]; text: string; tokens: number }): Chunk {
  return {
    id: `${index}`,
    blockIds: pending.blockIds,
    types: Array.from(new Set(pending.types)),
    text: pending.text,
    tokens: pending.tokens
  };
}
