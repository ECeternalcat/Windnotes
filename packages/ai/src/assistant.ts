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

import { parseCitations } from "./citations";
import { budgetSources, toSource } from "./context";
import { buildMessages, CHAT_NO_SOURCES_TASK, CHAT_TASK, REFLECT_TASK, SUMMARIZE_TASK, SYSTEM_PROMPT } from "./prompts";
import type {
  ActionResult,
  AIMessage,
  AIProvider,
  ChatTurn,
  NoteContext
} from "./types";

export type AssistantOptions = {
  model: string;
  /** Approximate maximum characters of note content sent per request. */
  maxContextChars?: number;
  temperature?: number;
  maxTokens?: number;
};

export type ChatRequest = {
  question: string;
  /** Notes allowed for this request, in priority order. */
  sources: NoteContext[];
  history?: ChatTurn[];
  signal?: AbortSignal;
};

/** Smallest excerpt kept when the context budget is exhausted. */
const MIN_CONTEXT_CHARS = 2000;

/**
 * Composes the provider with versioned prompts and citation validation for the
 * Windnotes AI actions. It is pure with respect to storage: callers decide
 * which notes may be used and persist nothing here.
 */
export class AIAssistant {
  private readonly maxContextChars: number;

  constructor(
    private readonly provider: AIProvider,
    private readonly options: AssistantOptions
  ) {
    this.maxContextChars = Math.max(MIN_CONTEXT_CHARS, options.maxContextChars ?? 24_000);
  }

  get model() {
    return this.options.model;
  }

  async summarize(note: NoteContext, signal?: AbortSignal): Promise<ActionResult> {
    return this.run({ system: SYSTEM_PROMPT, notes: [note], question: SUMMARIZE_TASK, signal });
  }

  async reflect(
    note: NoteContext,
    relatedNotes: NoteContext[] = [],
    signal?: AbortSignal
  ): Promise<ActionResult> {
    const notes = [note, ...relatedNotes.filter((item) => item.noteId !== note.noteId)];
    return this.run({ system: SYSTEM_PROMPT, notes, question: REFLECT_TASK, signal });
  }

  async chat(request: ChatRequest): Promise<ActionResult> {
    const { question, sources, history = [], signal } = request;
    const system = `${SYSTEM_PROMPT}\n\n${sources.length ? CHAT_TASK : CHAT_NO_SOURCES_TASK}`;
    return this.run({ system, notes: sources, history, question: question.trim(), signal });
  }

  private async run(params: {
    system: string;
    notes: NoteContext[];
    history?: ChatTurn[];
    question: string;
    signal?: AbortSignal;
  }): Promise<ActionResult> {
    const { system, notes, history = [], question, signal } = params;
    const { sources } = budgetSources(notes.map(toSource), this.maxContextChars);
    if (!sources.length && notes.length) {
      // The budget could not fit anything; keep the first note with a hard minimum.
      sources.push(
        toSource({ ...notes[0], text: notes[0].text.slice(0, MIN_CONTEXT_CHARS) }, 0)
      );
    }
    const historyMessages: AIMessage[] = history.map((turn) => ({
      role: turn.role,
      content: turn.content
    }));
    const messages = buildMessages({ system, sources, history: historyMessages, question });
    const response = await this.provider.chat({
      model: this.options.model,
      messages,
      temperature: this.options.temperature ?? 0.4,
      maxTokens: this.options.maxTokens,
      signal
    });
    const parsed = parseCitations(response.content, sources.map((source) => source.id));
    return {
      text: parsed.text,
      segments: parsed.segments,
      cited: parsed.cited,
      unknownCitations: parsed.unknown,
      truncated: !!response.truncated
    };
  }
}
