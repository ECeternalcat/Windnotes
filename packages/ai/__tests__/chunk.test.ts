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
import { chunkBlocks } from "../src/chunk";
import { estimateTokens } from "../src/context";

const block = (index: number, type: string, content: string) => ({ id: `p${index}`, type, content });

describe("chunkBlocks", () => {
  it("merges consecutive small blocks and keeps their ids", () => {
    const chunks = chunkBlocks([
      block(1, "p", "First short paragraph."),
      block(2, "p", "Second short paragraph."),
      block(3, "blockquote", "A quote.")
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].blockIds).toEqual(["p1", "p2", "p3"]);
    expect(chunks[0].types).toEqual(["p", "blockquote"]);
    expect(chunks[0].text).toBe("First short paragraph.\nSecond short paragraph.\nA quote.");
  });

  it("never exceeds the token limit and splits long blocks with overlap", () => {
    const long = Array.from({ length: 40 }, (_, index) => `Sentence number ${index} is about a fairly detailed thought.`).join(" ");
    const chunks = chunkBlocks([block(1, "p", long)], { maxTokens: 100 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.tokens).toBeLessThanOrEqual(100);
      expect(chunk.blockIds).toEqual(["p1"]);
    }
    expect(chunks[0].text).toContain("Sentence number 0");
    expect(chunks.map((chunk) => chunk.id)).toEqual(chunks.map((_, index) => `${index}`));
  });

  it("splits single oversized sentences by characters", () => {
    const huge = "x".repeat(5000);
    const chunks = chunkBlocks([block(1, "p", huge)], { maxTokens: 256, overlap: 32 });
    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) expect(estimateTokens(chunk.text)).toBeLessThanOrEqual(256);
  });

  it("skips empty and media blocks and handles CJK text", () => {
    const chunks = chunkBlocks([
      block(1, "img", ""),
      block(2, "p", "   "),
      block(3, "p", "這是一段中文筆記內容，用來測試區塊切分。")
    ]);
    expect(chunks).toHaveLength(1);
    expect(chunks[0].blockIds).toEqual(["p3"]);
  });

  it("returns nothing for empty input", () => {
    expect(chunkBlocks([])).toEqual([]);
  });
});
