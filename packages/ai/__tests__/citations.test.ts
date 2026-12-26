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
import { findCitationGroups, isCitationGroup, parseCitations, stripCitations } from "../src/citations";

describe("findCitationGroups", () => {
  it("finds single and combined citations", () => {
    const groups = findCitationGroups("One [S1] two [S2, S3] three [ S4 ]");
    expect(groups.map((group) => group.ids)).toEqual([["S1"], ["S2", "S3"]]);
    expect("One [S1] two".slice(groups[0].start, groups[0].end)).toBe("[S1]");
  });

  it("ignores markdown links and ordinary brackets", () => {
    expect(findCitationGroups("[S1](https://example.com) [1] [note]")).toEqual([]);
    expect(isCitationGroup("S1, S2")).toBe(true);
    expect(isCitationGroup("see also")).toBe(false);
  });
});

describe("parseCitations", () => {
  it("splits text and citations into segments", () => {
    const result = parseCitations("You value privacy [S1] and speed [S2, S1].", ["S1", "S2"]);
    expect(result.segments).toEqual([
      { type: "text", text: "You value privacy " },
      { type: "citations", ids: ["S1"] },
      { type: "text", text: " and speed " },
      { type: "citations", ids: ["S2", "S1"] },
      { type: "text", text: "." }
    ]);
    expect(result.cited).toEqual(["S1", "S2"]);
    expect(result.unknown).toEqual([]);
    expect(result.text).toBe("You value privacy and speed .");
  });

  it("removes hallucinated citations and keeps valid ids from mixed groups", () => {
    const result = parseCitations("Claim [S9]. Claim [S1, S9].", ["S1"]);
    expect(result.unknown).toEqual(["S9"]);
    expect(result.cited).toEqual(["S1"]);
    expect(result.segments).toEqual([
      { type: "text", text: "Claim . Claim " },
      { type: "citations", ids: ["S1"] },
      { type: "text", text: "." }
    ]);
    expect(result.text).toBe("Claim . Claim .");
  });

  it("returns plain text when nothing is cited", () => {
    const result = parseCitations("Just text", ["S1"]);
    expect(result).toMatchObject({ text: "Just text", cited: [], unknown: [] });
    expect(result.segments).toEqual([{ type: "text", text: "Just text" }]);
  });

  it("strips citations", () => {
    expect(stripCitations("Idea [S1] more [S2, S3] end")).toBe("Idea more end");
  });
});
