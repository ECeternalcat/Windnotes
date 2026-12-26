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

export type AIRole = "system" | "user" | "assistant";

export type AIMessage = {
  role: AIRole;
  content: string;
};

export type AIModelInfo = {
  id: string;
  label?: string;
};

export type AIProviderCapabilities = Readonly<{
  chat: boolean;
  embeddings: boolean;
  streaming: boolean;
  listsModels: boolean;
}>;

export type AIChatRequest = {
  model: string;
  messages: AIMessage[];
  temperature?: number;
  maxTokens?: number;
  signal?: AbortSignal;
};

export type AIUsage = {
  promptTokens?: number;
  completionTokens?: number;
};

export type AIChatResponse = {
  content: string;
  model?: string;
  /** True when the model stopped because it reached the token limit. */
  truncated?: boolean;
  usage?: AIUsage;
};

export interface AIProvider {
  readonly id: string;
  readonly capabilities: AIProviderCapabilities;
  listModels(signal?: AbortSignal): Promise<AIModelInfo[]>;
  chat(request: AIChatRequest): Promise<AIChatResponse>;
}

export interface EmbeddingProvider {
  readonly id: string;
  embed(
    input: string[],
    model: string,
    signal?: AbortSignal
  ): Promise<number[][]>;
}

/**
 * A piece of note content supplied to the model as evidence. The `id` is a
 * request-scoped citation label (such as "S1") that the model may reference.
 */
export type Source = {
  id: string;
  noteId: string;
  title: string;
  dateEdited?: number;
  text: string;
  blockIds?: string[];
};

/** Minimal description of a note used to build a source. */
export type NoteContext = {
  noteId: string;
  title: string;
  text: string;
  dateEdited?: number;
};

/** A content block as produced by the Notesnook content types. */
export type BlockInput = {
  id: string;
  type: string;
  content: string;
};

export type Chunk = {
  id: string;
  blockIds: string[];
  types: string[];
  text: string;
  tokens: number;
};

export type IndexEntry = {
  id: string;
  noteId: string;
  chunk: Chunk;
  /** Base64 encoded little-endian Float32 vector. */
  vector: string;
};

export type ScoredEntry = {
  entry: IndexEntry;
  score: number;
};

export type Segment =
  | { type: "text"; text: string }
  | { type: "citations"; ids: string[] };

export type ActionResult = {
  /** Answer with invalid citation groups removed. */
  text: string;
  segments: Segment[];
  /** Citation ids that were used and that exist in the supplied sources. */
  cited: string[];
  /** Citation ids returned by the model that do not exist in the sources. */
  unknownCitations: string[];
  truncated: boolean;
};

export type ChatTurn = {
  role: "user" | "assistant";
  content: string;
};
