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

import type { NoteContext, Source } from "./types";

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f\uac00-\ud7af]/;

/** Smallest excerpt that is still useful as evidence. */
export const MIN_USEFUL_CHARS = 200;

/**
 * Rough token estimate. CJK characters are counted as one token each and
 * other text as roughly four characters per token. Only used for budgeting.
 */
export function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (CJK.test(char)) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / 4);
}

export function citationId(index: number): string {
  return `S${index}`;
}

/** Converts a note into a source; `index` is zero based, citations start at S1. */
export function toSource(note: NoteContext, index: number): Source {
  return {
    id: citationId(index + 1),
    noteId: note.noteId,
    title: note.title || "Untitled",
    dateEdited: note.dateEdited,
    text: note.text
  };
}

/** Truncates at a word or sentence boundary near the limit; never exceeds it. */
export function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 1) return maxChars === 1 ? "…" : "";
  const head = text.slice(0, maxChars - 1);
  const boundary = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(". "), head.lastIndexOf(" "));
  const cut = boundary > (maxChars - 1) * 0.6 ? boundary + 1 : maxChars - 1;
  return `${head.slice(0, cut).trimEnd()}…`;
}

/**
 * Gives every item an equal share of the budget and redistributes the space
 * that shorter items do not need to the longer ones. The sum never exceeds
 * the budget.
 */
function allocate(lengths: number[], budget: number): number[] {
  const limits = new Array(lengths.length).fill(0);
  let remaining = budget;
  let pending = lengths.map((_, index) => index);
  while (pending.length) {
    const share = Math.floor(remaining / pending.length);
    const stillTooLong: number[] = [];
    for (const index of pending) {
      if (lengths[index] <= share) {
        limits[index] = lengths[index];
        remaining -= lengths[index];
      } else {
        stillTooLong.push(index);
      }
    }
    if (stillTooLong.length === pending.length) {
      for (const index of stillTooLong) limits[index] = share;
      break;
    }
    pending = stillTooLong;
  }
  return limits;
}

export type BudgetResult = {
  sources: Source[];
  dropped: number;
  truncated: boolean;
};

/**
 * Fits sources into a character budget. Every source is kept when possible so
 * citations always have something to point at; long excerpts are truncated.
 * When the budget is too small to give each source a useful excerpt, the
 * lowest priority sources (the last ones) are dropped instead.
 */
export function budgetSources(sources: Source[], maxTotalChars: number): BudgetResult {
  if (!sources.length) return { sources: [], dropped: 0, truncated: false };
  const total = sources.reduce((sum, source) => sum + source.text.length, 0);
  if (total <= maxTotalChars) return { sources, dropped: 0, truncated: false };

  let kept = sources;
  let dropped = 0;
  while (kept.length > 1 && maxTotalChars / kept.length < MIN_USEFUL_CHARS) {
    kept = kept.slice(0, -1);
    dropped++;
  }
  const limits = allocate(
    kept.map((source) => source.text.length),
    maxTotalChars
  );
  return {
    sources: kept.map((source, index) =>
      limits[index] < source.text.length
        ? { ...source, text: truncateText(source.text, limits[index]) }
        : source
    ),
    dropped,
    truncated: true
  };
}

export function totalChars(notes: NoteContext[]): number {
  return notes.reduce((sum, note) => sum + note.title.length + note.text.length, 0);
}
