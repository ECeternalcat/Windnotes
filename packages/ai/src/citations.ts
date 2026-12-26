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

import type { Segment } from "./types";

const CITATION_SOURCE = /S\d{1,3}/;
const GROUP_BODY = new RegExp(`^(?:${CITATION_SOURCE.source})(?:\\s*,\\s*${CITATION_SOURCE.source})*$`);
// A citation group is `[S1]` or `[S1, S3]` that is not a Markdown link.
const CITATION_GROUP = /\[(S\d{1,3}(?:\s*,\s*S\d{1,3})*)\](?!\()/g;

export type CitationGroup = {
  ids: string[];
  start: number;
  end: number;
};

export type CitationParseResult = {
  /** Text with invalid citation groups removed. */
  text: string;
  segments: Segment[];
  /** Valid citation ids in order of first appearance. */
  cited: string[];
  /** Citation ids that were not part of the supplied sources. */
  unknown: string[];
};

export function findCitationGroups(text: string): CitationGroup[] {
  const groups: CitationGroup[] = [];
  for (const match of text.matchAll(CITATION_GROUP)) {
    const start = match.index ?? 0;
    groups.push({
      ids: match[1].split(/\s*,\s*/),
      start,
      end: start + match[0].length
    });
  }
  return groups;
}

/** True when a bracket group such as `[S1, S3]` is a citation reference. */
export function isCitationGroup(value: string): boolean {
  return GROUP_BODY.test(value);
}

/**
 * Splits an answer into text and citation segments. Citation ids that do not
 * belong to the supplied sources are treated as hallucinated and removed.
 */
export function parseCitations(text: string, validIds: Iterable<string>): CitationParseResult {
  const valid = new Set(validIds);
  const segments: Segment[] = [];
  const cited: string[] = [];
  const unknown: string[] = [];
  let cursor = 0;
  for (const group of findCitationGroups(text)) {
    const known = group.ids.filter((id) => valid.has(id));
    for (const id of group.ids) {
      if (!valid.has(id) && !unknown.includes(id)) unknown.push(id);
    }
    if (group.start > cursor) pushText(segments, text.slice(cursor, group.start));
    if (known.length) {
      for (const id of known) if (!cited.includes(id)) cited.push(id);
      segments.push({ type: "citations", ids: known });
    }
    cursor = group.end;
  }
  if (cursor < text.length) pushText(segments, text.slice(cursor));
  return { text: segmentsToText(segments), segments, cited, unknown };
}

function pushText(segments: Segment[], text: string) {
  if (!text) return;
  const previous = segments[segments.length - 1];
  if (previous && previous.type === "text") previous.text += text;
  else segments.push({ type: "text", text });
}

function segmentsToText(segments: Segment[]): string {
  return segments
    .map((segment) => (segment.type === "text" ? segment.text : ""))
    .join("")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}

export function stripCitations(text: string): string {
  return text.replace(CITATION_GROUP, "").replace(/[ \t]{2,}/g, " ").trim();
}
