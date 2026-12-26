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

import { describe, expect, it } from "vitest";
import {
  cosineSimilarity,
  decodeVector,
  encodeVector,
  groupByNote,
  topK,
  VectorIndex
} from "../src/embeddings";
import type { IndexEntry } from "../src/types";

describe("similarity", () => {
  it("computes cosine similarity", () => {
    expect(cosineSimilarity([1, 0], [1, 0])).toBeCloseTo(1);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1);
    expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    expect(cosineSimilarity([], [])).toBe(0);
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });

  it("ranks items with topK and honors the minimum score", () => {
    const items = [
      { id: "a", vector: [1, 0] },
      { id: "b", vector: [0, 1] },
      { id: "c", vector: [0.9, 0.1] }
    ];
    const results = topK([1, 0], items, 2, 0.5);
    expect(results.map((result) => result.item.id)).toEqual(["a", "c"]);
    expect(topK([1, 0], items, 5, 0.995)).toHaveLength(1);
  });
});

describe("vector codec", () => {
  it("round trips float32 vectors", () => {
    const vector = [0.25, -1.5, 3.14159, 1e-8, -2e-8, 0, 1];
    const decoded = decodeVector(encodeVector(vector));
    expect(decoded).toHaveLength(vector.length);
    decoded.forEach((value, index) => expect(value).toBeCloseTo(vector[index], 5));
    expect(decodeVector(encodeVector([1]))).toHaveLength(1);
  });

  it("is base64 of little endian float32", () => {
    expect(encodeVector([1])).toBe("AACAPw==");
    expect(encodeVector([1, 0])).toBe("AACAPwAAAAA=");
  });
});

describe("VectorIndex", () => {
  const entry = (id: string, noteId: string, vector: number[]): IndexEntry => ({
    id,
    noteId,
    chunk: { id, blockIds: ["p1"], types: ["p"], text: "text", tokens: 1 },
    vector: encodeVector(vector)
  });
  const entries = [
    entry("c1", "note-a", [1, 0]),
    entry("c2", "note-b", [0, 1]),
    entry("c3", "note-b", [0.95, 0.05])
  ];

  it("searches by similarity and supports filters", () => {
    const index = new VectorIndex(entries);
    expect(index.size).toBe(3);
    const results = index.search([1, 0], { k: 3, minScore: 0 });
    expect(results.map((result) => result.entry.id)).toEqual(["c1", "c3", "c2"]);
    expect(results[0].score).toBeCloseTo(1);
    const filtered = index.search([1, 0], { k: 3, filter: (item) => item.noteId === "note-b" });
    expect(filtered.map((result) => result.entry.id)).toEqual(["c3"]);
    expect(filtered).toHaveLength(1);
  });

  it("replaces and removes note entries immutably", () => {
    const index = new VectorIndex(entries);
    const replaced = index.withNoteEntries("note-b", [entry("c9", "note-b", [0, 1])]);
    expect(replaced.size).toBe(2);
    expect(replaced.entries.map((entry) => entry.id)).toEqual(["c1", "c9"]);
    expect(index.size).toBe(3);
    expect(index.withoutNote("note-missing")).toBe(index);
    expect(index.withoutNote("note-a").entries.map((entry) => entry.id)).toEqual(["c2", "c3"]);
  });

  it("groups results by note", () => {
    const grouped = groupByNote([
      { entry: entries[0], score: 1 },
      { entry: entries[1], score: 0.5 },
      { entry: entries[2], score: 0.4 }
    ]);
    expect([...grouped.keys()]).toEqual(["note-a", "note-b"]);
    expect(grouped.get("note-b")).toHaveLength(2);
  });
});
