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
import { budgetSources, estimateTokens, toSource, totalChars, truncateText } from "../src/context";

describe("estimateTokens", () => {
  it("counts CJK text as heavier than latin text", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("a".repeat(400))).toBe(100);
    expect(estimateTokens("筆記".repeat(100))).toBe(200);
    expect(estimateTokens("")).toBe(0);
  });
});

describe("truncateText", () => {
  it("prefers a boundary near the limit and marks the cut", () => {
    const text = "First sentence ends here. Second sentence is quite long indeed.";
    const truncated = truncateText(text, 40);
    expect(truncated.startsWith("First sentence ends here.")).toBe(true);
    expect(truncated.endsWith("…")).toBe(true);
    expect(truncateText("short", 10)).toBe("short");
    expect(truncateText("no spaces here", 5)).toBe("no s…");
  });
});

describe("budgetSources", () => {
  const make = (id: string, length: number) => ({
    id,
    noteId: `note-${id}`,
    title: id,
    text: "x".repeat(length)
  });

  it("returns sources untouched when they fit", () => {
    const sources = [make("S1", 10), make("S2", 20)];
    expect(budgetSources(sources, 100)).toEqual({ sources, dropped: 0, truncated: false });
  });

  it("truncates long sources and gives short ones their full length", () => {
    const { sources, dropped, truncated } = budgetSources([make("S1", 5000), make("S2", 100)], 2000);
    expect(truncated).toBe(true);
    expect(dropped).toBe(0);
    expect(sources[1].text).toHaveLength(100);
    expect(sources[0].text.length).toBeGreaterThan(1500);
    expect(sources[0].text.length).toBeLessThanOrEqual(1900);
    expect(sources[0].text.endsWith("…")).toBe(true);
  });

  it("drops sources that would be cut to nothing", () => {
    const sources = Array.from({ length: 50 }, (_, index) => make(`S${index + 1}`, 1000));
    const result = budgetSources(sources, 2000);
    expect(result.truncated).toBe(true);
    expect(result.dropped).toBeGreaterThan(0);
    expect(result.sources.length + result.dropped).toBe(50);
    const total = result.sources.reduce((sum, source) => sum + source.text.length, 0);
    expect(total).toBeLessThanOrEqual(2000);
  });

  it("handles empty input", () => {
    expect(budgetSources([], 100)).toEqual({ sources: [], dropped: 0, truncated: false });
  });
});

describe("toSource", () => {
  it("assigns sequential citation ids and default titles", () => {
    const source = toSource({ noteId: "n", title: "", text: "body", dateEdited: 5 }, 3);
    expect(source).toEqual({ id: "S4", noteId: "n", title: "Untitled", dateEdited: 5, text: "body" });
  });

  it("measures total characters", () => {
    expect(totalChars([{ noteId: "a", title: "ab", text: "cde" }])).toBe(5);
  });
});
