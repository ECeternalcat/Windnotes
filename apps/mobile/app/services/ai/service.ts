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

import {
  AIAssistant,
  AIError,
  isAIError,
  groupByNote,
  type ActionResult,
  toSource,
  truncateText,
  type AIErrorCode,
  type ChatTurn,
  type NoteContext,
  type Source
} from "@windnotes/ai";
import { strings } from "@notesnook/intl";
import { Note } from "@notesnook/core";
import { presentDialog } from "../../components/dialog/functions";
import { useTabStore } from "../../screens/editor/tiptap/use-tab-store";
import { db } from "../../common/database";
import { useUserStore } from "../../stores/use-user-store";
import { convertNoteToText } from "../../utils/note-to-text";
import {
  AI_SETTINGS_KEY,
  clearAICredentials,
  createAIProvider,
  getAIApiKey,
  getAISettings,
  isAIConfigured,
  isLocalAI,
  type AISettings
} from "./config";
import {
  clearIndex,
  indexNewNotes,
  removeFromIndex,
  searchIndex,
  type EmbeddingSource
} from "./index-store";

const EXCLUDED_KEY = "windnotes.ai.excluded";
const DISCLOSURE_KEY = "windnotes.ai.disclosure";
const CHAT_REGISTRY_KEY = "windnotes.ai.chats";
const chatKey = (id: string) => `windnotes.ai.chat.${id}`;
const MAX_CHAT_TURNS = 24;
const MAX_RETRIEVED_NOTES = 8;
const MAX_RETRIEVAL_CHARS = 60_000;

export type AIAccessScope = "note" | "selected" | "vault";
export type RetrievalMode = "none" | "semantic" | "keyword" | "retrieved";
export type AIChatScope =
  | { kind: "note"; note: Note }
  | { kind: "selected"; notes: Note[] }
  | { kind: "vault"; current?: Note };

export type AIResult = ActionResult & {
  /** Sources exactly as the model saw them, with their citation ids. */
  sources: Source[];
  retrieval: RetrievalMode;
};

export type StoredChat = {
  id: string;
  noteId?: string;
  title: string;
  turns: ChatTurn[];
  updated: number;
};

/** AI never runs while the app (or its database) is locked. */
export function assertAIUnlocked() {
  if (useUserStore.getState().appLocked) {
    throw new AIError("indexLocked", "Unlock Windnotes to use AI.");
  }
}

export async function isAIReady(): Promise<boolean> {
  const settings = await getAISettings();
  return isAIConfigured(settings);
}

export async function getAssistant(): Promise<AIAssistant> {
  assertAIUnlocked();
  const settings = await getAISettings();
  if (!isAIConfigured(settings)) {
    throw new AIError("notConfigured", "AI is not configured.");
  }
  const apiKey = settings.provider === "local" ? undefined : await getAIApiKey();
  return new AIAssistant(createAIProvider(settings, apiKey), { model: settings.model.trim() });
}

export async function getEmbeddingSource(): Promise<EmbeddingSource | undefined> {
  const settings = await getAISettings();
  const model = settings.embeddingModel?.trim();
  if (!model) return undefined;
  const apiKey = settings.provider === "local" ? undefined : await getAIApiKey();
  const provider = createAIProvider(settings, apiKey);
  return { model, embed: (input, signal) => provider.embed(input, model, signal) };
}

export async function listModels(settings: AISettings, apiKey?: string, signal?: AbortSignal) {
  const key = settings.provider === "local" ? undefined : apiKey || (await getAIApiKey());
  return createAIProvider(settings, key).listModels(signal);
}

/** Plain text of a note, or undefined when it is empty. Throws when locked. */
export async function getNoteContext(note: Note): Promise<NoteContext | undefined> {
  if (!note || note.type !== "note") return undefined;
  if (await db.vaults.itemExists(note)) {
    throw new AIError("contentLocked", "Unlock this note to use AI.");
  }
  const text = await convertNoteToText(note);
  if (!text || !text.trim()) return undefined;
  return { noteId: note.id, title: note.title || "", dateEdited: note.dateEdited, text };
}

async function getNotesContexts(notes: Note[], excluded: Set<string>): Promise<NoteContext[]> {
  const contexts: NoteContext[] = [];
  for (const note of notes) {
    if (!note || excluded.has(note.id)) continue;
    const context = await getNoteContext(note).catch(() => undefined);
    if (context) contexts.push(context);
  }
  return contexts;
}

export async function getExcludedNoteIds(): Promise<Set<string>> {
  const stored = await db.config().getItem(EXCLUDED_KEY);
  return new Set(Array.isArray(stored) ? stored.filter((id): id is string => typeof id === "string") : []);
}

export async function setExcludedFromAI(noteId: string, excluded: boolean) {
  const list = await getExcludedNoteIds();
  excluded ? list.add(noteId) : list.delete(noteId);
  await db.config().setItem(EXCLUDED_KEY, [...list]);
  if (excluded) await removeFromIndex(noteId);
}

export async function isExcludedFromAI(noteId: string) {
  return (await getExcludedNoteIds()).has(noteId);
}

function formatKb(chars: number) {
  return Math.max(1, Math.round(chars / 1024));
}

/**
 * Asks for confirmation before note text leaves the device. Local endpoints
 * skip the question; remote providers are confirmed once per host and scope.
 */
export async function confirmRemoteDisclosure(options: {
  settings: AISettings;
  scope: AIAccessScope;
  notes: number;
  chars: number;
}): Promise<boolean> {
  const { settings, scope, notes, chars } = options;
  if (isLocalAI(settings)) return true;
  let host = settings.baseUrl;
  try {
    host = createAIProvider(settings).host;
  } catch {
    /* keep the raw address */
  }
  const key = `${host}|${scope}`;
  const stored = (await db.config().getItem(DISCLOSURE_KEY)) as Record<string, true> | undefined;
  const acknowledged = stored && typeof stored === "object" ? stored : {};
  if (acknowledged[key]) return true;

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    presentDialog({
      context: "local",
      title: strings.aiSendTitle(),
      paragraph: strings.aiSendDesc(notes, formatKb(chars), host),
      positiveText: strings.aiSend(),
      negativeText: strings.cancel(),
      check: { info: strings.aiSendDontAsk(), defaultValue: true },
      positivePress: async (_input?: string, checked?: boolean) => {
        if (checked) {
          await db.config().setItem(DISCLOSURE_KEY, { ...acknowledged, [key]: true });
        }
        settle(true);
        return true;
      },
      onClose: () => settle(false)
    });
  });
}

async function assertNotExcluded(note: Note) {
  if (await isExcludedFromAI(note.id)) {
    throw new AIError("excludedFromAI", "This note is excluded from AI.");
  }
}

export async function summarizeNote(note: Note, signal?: AbortSignal): Promise<AIResult> {
  const assistant = await getAssistant();
  await assertNotExcluded(note);
  const context = await getNoteContext(note);
  if (!context) throw new AIError("emptyContent", "This note is empty.");
  const settings = await getAISettings();
  if (!(await confirmRemoteDisclosure({ settings, scope: "note", notes: 1, chars: context.text.length }))) {
    throw new AIError("cancelled", "The AI request was cancelled.");
  }
  const result = await assistant.summarize(context, signal);
  return { ...result, sources: [toSource(context, 0)], retrieval: "none" };
}

export async function reflectNote(
  note: Note,
  related: NoteContext[] = [],
  signal?: AbortSignal
): Promise<AIResult> {
  const assistant = await getAssistant();
  await assertNotExcluded(note);
  const context = await getNoteContext(note);
  if (!context) throw new AIError("emptyContent", "This note is empty.");
  const settings = await getAISettings();
  const chars = [context, ...related].reduce((sum, item) => sum + item.text.length, 0);
  const scope: AIAccessScope = related.length ? "selected" : "note";
  if (!(await confirmRemoteDisclosure({ settings, scope, notes: 1 + related.length, chars }))) {
    throw new AIError("cancelled", "The AI request was cancelled.");
  }
  const result = await assistant.reflect(context, related, signal);
  return {
    ...result,
    sources: [context, ...related].map((item, index) => toSource(item, index)),
    retrieval: related.length ? "retrieved" : "none"
  };
}

/**
 * Finds notes related to a question. Uses the local vector index when an
 * embedding model is configured and falls back to the existing keyword
 * search, so "My notes" works even without embeddings.
 */
export async function retrieveNotes(
  question: string,
  options: {
    exclude: Set<string>;
    signal?: AbortSignal;
    onProgress?: (message: string) => void;
  }
): Promise<{ contexts: NoteContext[]; retrieval: RetrievalMode }> {
  const { exclude, signal, onProgress } = options;
  const embedding = await getEmbeddingSource();
  if (embedding) {
    onProgress?.(strings.aiIndexingNotes());
    await indexNewNotes(embedding, (id) => exclude.has(id), undefined, signal);
    onProgress?.("");
    const [vector] = await embedding.embed([question], signal);
    const results = await searchIndex(vector, {
      k: 40,
      minScore: 0.25,
      filter: (entry) => !exclude.has(entry.noteId)
    });
    const byNote = [...groupByNote(results).entries()]
      .map(([noteId, entries]) => ({
        noteId,
        score: Math.max(...entries.map((entry) => entry.score)),
        chunks: entries.map((entry) => entry.entry.chunk.text)
      }))
      .sort((a, b) => b.score - a.score)
      .slice(0, MAX_RETRIEVED_NOTES);
    const contexts: NoteContext[] = [];
    for (const item of byNote) {
      const note = await db.notes.note(item.noteId);
      if (!note) continue;
      const context = await getNoteContext(note).catch(() => undefined);
      if (!context) continue;
      contexts.push({ ...context, text: item.chunks.join("\n\n") || context.text });
    }
    return { contexts, retrieval: contexts.length ? "semantic" : "none" };
  }
  const found = await db.lookup.notes(question).items(MAX_RETRIEVED_NOTES * 2);
  const notes: Note[] = [];
  for (const note of found) {
    if (!note || note.type !== "note" || exclude.has(note.id)) continue;
    notes.push(note);
    if (notes.length >= MAX_RETRIEVED_NOTES) break;
  }
  return { contexts: await getNotesContexts(notes, exclude), retrieval: notes.length ? "keyword" : "none" };
}

export async function chatWithAI(request: {
  scope: AIChatScope;
  question: string;
  history?: ChatTurn[];
  signal?: AbortSignal;
  onProgress?: (message: string) => void;
}): Promise<AIResult> {
  const assistant = await getAssistant();
  const { scope, question, history = [], signal, onProgress } = request;
  const excluded = await getExcludedNoteIds();
  let sources: NoteContext[] = [];
  let retrieval: RetrievalMode = "none";

  if (scope.kind === "note") {
    await assertNotExcluded(scope.note);
    const context = await getNoteContext(scope.note);
    if (!context) throw new AIError("emptyContent", "This note is empty.");
    sources = [context];
  } else if (scope.kind === "selected") {
    sources = await getNotesContexts(scope.notes, excluded);
    if (!sources.length) throw new AIError("excludedFromAI", "No selected notes are available to AI.");
  } else {
    if (scope.current) {
      if (!excluded.has(scope.current.id)) {
        const context = await getNoteContext(scope.current).catch(() => undefined);
        if (context) sources.push(context);
      }
    }
    const retrieved = await retrieveNotes(question, { exclude: excluded, signal, onProgress });
    retrieval = retrieved.retrieval;
    for (const context of retrieved.contexts) {
      if (!sources.some((source) => source.noteId === context.noteId)) sources.push(context);
    }
  }

  const settings = await getAISettings();
  const chars = sources.reduce((sum, source) => sum + source.text.length, 0);
  const scopeLevel: AIAccessScope = scope.kind;
  if (!(await confirmRemoteDisclosure({ settings, scope: scopeLevel, notes: sources.length, chars }))) {
    throw new AIError("cancelled", "The AI request was cancelled.");
  }
  // Hard cap on what is read from the vault for one question; the assistant
  // then applies the model's own context budget.
  const perSource = Math.max(2000, Math.floor(MAX_RETRIEVAL_CHARS / Math.max(1, sources.length)));
  const trimmed = sources.map((source) =>
    source.text.length > perSource ? { ...source, text: truncateText(source.text, perSource) } : source
  );
  const result = await assistant.chat({ question, sources: trimmed, history, signal });
  return { ...result, sources: trimmed.map((item, index) => toSource(item, index)), retrieval };
}

export function scopeLabel(scope: AIChatScope): string {
  if (scope.kind === "note") return strings.aiContextThisNote();
  if (scope.kind === "selected") return strings.aiContextSelected(scope.notes.length);
  return strings.aiContextVault();
}

/* Chat history: stored locally in the encrypted database, never synced. */

export async function loadChat(id: string): Promise<StoredChat | undefined> {
  const stored = (await db.config().getItem(chatKey(id))) as StoredChat | undefined;
  return stored && Array.isArray(stored.turns) ? stored : undefined;
}

export async function saveChat(chat: StoredChat) {
  const turns = chat.turns.slice(-MAX_CHAT_TURNS);
  await db.config().setItem(chatKey(chat.id), { ...chat, turns, updated: Date.now() });
  const registry = (await db.config().getItem(CHAT_REGISTRY_KEY)) as string[] | undefined;
  const ids = new Set(Array.isArray(registry) ? registry : []);
  ids.add(chat.id);
  await db.config().setItem(CHAT_REGISTRY_KEY, [...ids]);
}

export async function deleteChat(id: string) {
  await db.config().removeItem(chatKey(id));
  const registry = (await db.config().getItem(CHAT_REGISTRY_KEY)) as string[] | undefined;
  await db.config().setItem(
    CHAT_REGISTRY_KEY,
    (Array.isArray(registry) ? registry : []).filter((item) => item !== id)
  );
}

/** Removes provider settings, the stored API key, the index and chat history. */
export async function resetAISettings() {
  await clearAICredentials();
  await clearAIChats();
  await clearIndex();
  await db.config().removeItem(AI_SETTINGS_KEY);
  await db.config().removeItem(DISCLOSURE_KEY);
}

export async function clearAIChats() {
  const registry = (await db.config().getItem(CHAT_REGISTRY_KEY)) as string[] | undefined;
  for (const id of Array.isArray(registry) ? registry : []) {
    await db.config().removeItem(chatKey(id));
  }
  await db.config().removeItem(CHAT_REGISTRY_KEY);
}

/* Turning AI output into note content. */

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Minimal Markdown → tiptap HTML for AI output (headings, lists, paragraphs). */
export function markdownToHtml(markdown: string): string {
  const lines = markdown.replace(/\r/g, "").split("\n");
  const html: string[] = [];
  let list: "ul" | "ol" | undefined;
  const closeList = () => {
    if (list) html.push(`</${list}>`);
    list = undefined;
  };
  const inline = (text: string) =>
    escapeHtml(text.trim())
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*/g, "$1<em>$2</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  for (const raw of lines) {
    const line = raw.trimEnd();
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const bullet = /^[-*+]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = Math.min(6, heading[1].length);
      html.push(`<h${level}>${inline(heading[2])}</h${level}>`);
    } else if (bullet || numbered) {
      const kind = bullet ? "ul" : "ol";
      if (list !== kind) closeList();
      list = kind;
      html.push(`<li><p>${inline((bullet || numbered)![1])}</p></li>`);
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      html.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  return html.join("");
}

/**
 * Appends AI output to a note. When the note is open in the editor the
 * database is not touched; the caller should paste instead.
 */
export async function appendToNote(note: Note, markdown: string): Promise<boolean> {
  if (!note?.id) return false;
  if (useTabStore.getState().getTabsForNote(note.id).length) return false;
  const content = note.contentId ? await db.content.get(note.contentId) : undefined;
  const existing = content?.data || "";
  await db.notes.add({
    id: note.id,
    content: { type: "tiptap", data: `${existing}<p><br></p>${markdownToHtml(markdown)}` }
  });
  return true;
}

export async function createNoteFromAI(title: string, markdown: string): Promise<string | undefined> {
  const id = await db.notes.add({
    title,
    content: { type: "tiptap", data: markdownToHtml(markdown) }
  });
  return id;
}

/** Maps an error to a translatable, user facing message. */
export function aiErrorMessage(error: unknown): string {
  if (isAIError(error)) {
    const key = error.code as AIErrorCode;
    const table = strings.aiErrors as unknown as Record<string, () => string>;
    return table[key]?.() || strings.aiErrors.unknown();
  }
  return strings.aiErrors.unknown();
}
