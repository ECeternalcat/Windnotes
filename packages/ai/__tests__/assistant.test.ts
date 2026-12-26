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
import { AIAssistant } from "../src/assistant";
import { CHAT_NO_SOURCES_TASK, CHAT_TASK, SUMMARIZE_TASK } from "../src/prompts";
import type { AIChatRequest, AIChatResponse, AIProvider, NoteContext } from "../src/types";

function fakeProvider(reply: string) {
  const requests: AIChatRequest[] = [];
  const provider: AIProvider = {
    id: "fake",
    capabilities: { chat: true, embeddings: false, streaming: false, listsModels: false },
    listModels: async () => [],
    chat: async (request) => {
      requests.push(request);
      const response: AIChatResponse = { content: reply, truncated: request.model === "truncated" };
      return response;
    }
  };
  return { provider, requests };
}

const note: NoteContext = {
  noteId: "note-1",
  title: "Journal",
  text: "I want the tool to stay simple. Local-first matters to me.",
  dateEdited: 1_700_000_000_000
};

describe("AIAssistant", () => {
  it("summarizes with the system prompt and a fenced source", async () => {
    const { provider, requests } = fakeProvider("- Simple\n- Local-first");
    const assistant = new AIAssistant(provider, { model: "m" });
    const result = await assistant.summarize(note);
    expect(result.text).toBe("- Simple\n- Local-first");
    expect(result.cited).toEqual([]);
    expect(requests).toHaveLength(1);
    const [system, source, task] = requests[0].messages;
    expect(system.role).toBe("system");
    expect(system.content).toContain("Windnotes AI");
    expect(source.role).toBe("user");
    expect(source.content).toMatch(/<<<[a-z0-9]{12} note S1>>>/);
    expect(source.content).toContain(note.text);
    expect(task).toEqual({ role: "user", content: SUMMARIZE_TASK });
    expect(requests[0].model).toBe("m");
  });

  it("validates citations in chat answers", async () => {
    const { provider, requests } = fakeProvider("You value simplicity [S1] and also [S7].");
    const assistant = new AIAssistant(provider, { model: "m" });
    const result = await assistant.chat({ question: "What do I value?", sources: [note] });
    expect(result.cited).toEqual(["S1"]);
    expect(result.unknownCitations).toEqual(["S7"]);
    expect(result.text).toBe("You value simplicity and also .");
    expect(result.segments).toContainEqual({ type: "citations", ids: ["S1"] });
    expect(requests[0].messages[0].content).toContain(CHAT_TASK);
    expect(requests[0].messages.at(-1)).toEqual({ role: "user", content: "What do I value?" });
  });

  it("keeps conversation history between the sources and the new question", async () => {
    const { provider, requests } = fakeProvider("ok");
    const assistant = new AIAssistant(provider, { model: "m" });
    await assistant.chat({
      question: "And before that?",
      sources: [note],
      history: [
        { role: "user", content: "What do I value?" },
        { role: "assistant", content: "Simplicity [S1]." }
      ]
    });
    expect(requests[0].messages.map((message) => message.role)).toEqual([
      "system",
      "user",
      "user",
      "assistant",
      "user"
    ]);
    expect(requests[0].messages[3].content).toBe("Simplicity [S1].");
    expect(requests[0].messages[4].content).toBe("And before that?");
  });

  it("uses the no-sources prompt when nothing is provided", async () => {
    const { provider, requests } = fakeProvider("General answer");
    const assistant = new AIAssistant(provider, { model: "m" });
    await assistant.chat({ question: "What is a kernel?", sources: [] });
    expect(requests[0].messages).toHaveLength(2);
    expect(requests[0].messages[0].content).toContain(CHAT_NO_SOURCES_TASK);
  });

  it("keeps the current note first and removes duplicates in reflect", async () => {
    const { provider, requests } = fakeProvider("## What you seem to believe\n- x");
    const assistant = new AIAssistant(provider, { model: "m" });
    const other: NoteContext = { noteId: "note-2", title: "Older", text: "Older thought" };
    await assistant.reflect(note, [other, note]);
    const source = requests[0].messages[1].content;
    expect(source.indexOf("note S1")).toBeLessThan(source.indexOf("note S2"));
    expect(source.match(/note S\d/g)).toHaveLength(2);
  });

  it("respects the context budget and reports truncation", async () => {
    const { provider, requests } = fakeProvider("long answer");
    const assistant = new AIAssistant(provider, { model: "truncated", maxContextChars: 300 });
    const big: NoteContext = { noteId: "n", title: "t", text: "y".repeat(5000) };
    const result = await assistant.summarize(big);
    expect(result.truncated).toBe(true);
    const source = requests[0].messages[1].content;
    expect(source.length).toBeLessThan(3000);
  });
});
