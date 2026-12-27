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

import { Button, Flex, Input, Text } from "@theme-ui/components";
import { AIError, type ChatTurn, type Segment, type Source } from "@windnotes/ai";
import { type Note } from "@notesnook/core";
import { strings } from "@notesnook/intl";
import { useEffect, useRef, useState } from "react";
import { FlexScrollContainer } from "../components/scroll-container";
import { BaseDialogProps, DialogManager } from "../common/dialog-manager";
import { db } from "../common/db";
import {
  getAISettings,
  isLocalAI,
  isAIConfigured,
  type AIAccessLevel
} from "../services/ai/config";
import {
  aiErrorMessage,
  appendToNote,
  chatWithAI,
  createNoteFromAI,
  deleteChat,
  isExcludedFromAI,
  loadChat,
  reflectNote,
  retrieveNotes,
  saveChat,
  scopeLabel,
  setExcludedFromAI,
  summarizeNote,
  type AIChatScope,
  type AIResult,
  type RetrievalMode
} from "../services/ai/service";
import { useEditorStore } from "../stores/editor-store";
import { showToast } from "../utils/toast";
import Dialog from "../components/dialog";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  segments?: Segment[];
  sources?: Source[];
  unknown?: string[];
  truncated?: boolean;
  retrieval?: RetrievalMode;
};

type ScopeKind = AIChatScope["kind"];

const SUGGESTIONS = () => [
  strings.aiSuggestThemes(),
  strings.aiSuggestContradictions(),
  strings.aiSuggestOpen()
];

type AIDialogProps = BaseDialogProps<false> & { noteId: string };

export const AIDialog = DialogManager.register(function AIDialog({
  noteId,
  onClose
}: AIDialogProps) {
  const [note, setNote] = useState<Note>();
  const [scopeKind, setScopeKind] = useState<ScopeKind>("note");
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [excluded, setExcluded] = useState(false);
  const [configured, setConfigured] = useState(true);
  const [local, setLocal] = useState(false);
  const [access, setAccess] = useState<AIAccessLevel>("note");
  const abort = useRef<AbortController | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [settings, isExcluded, item] = await Promise.all([
          getAISettings(),
          isExcludedFromAI(noteId),
          db.notes.note(noteId)
        ]);
        if (cancelled) return;
        setConfigured(isAIConfigured(settings));
        setLocal(isLocalAI(settings));
        setAccess(settings.access);
        setExcluded(isExcluded);
        setNote(item as Note | undefined);
        const saved = await loadChat(`note:${noteId}`);
        if (!cancelled && saved?.turns)
          setMessages(
            saved.turns.map((turn, index) => ({
              id: `saved-${index}`,
              ...turn
            }))
          );
      } catch {
        /* keep defaults */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [noteId]);

  useEffect(() => () => abort.current?.abort(), []);

  const push = (message: Message) => {
    setMessages((previous) => {
      const next = [...previous, message];
      void saveChat({
        id: `note:${noteId}`,
        noteId,
        title: note?.title || "",
        // Only the raw question and answer are persisted.
        turns: next.map((item) => ({
          role: item.role,
          content: item.content
        }) as ChatTurn),
        updated: Date.now()
      }).catch(() => undefined);
      return next;
    });
    setTimeout(
      () =>
        scrollRef.current?.scrollTo({
          top: scrollRef.current.scrollHeight,
          behavior: "smooth"
        }),
      50
    );
  };

  const run = async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setProgress("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      await operation(controller.signal);
    } catch (e) {
      if (!(e instanceof AIError && e.code === "cancelled"))
        setError(aiErrorMessage(e));
    } finally {
      abort.current = undefined;
      setBusy(false);
      setProgress("");
    }
  };

  const scope: AIChatScope =
    scopeKind === "note"
      ? { kind: "note", note: note as Note }
      : scopeKind === "selected"
        ? { kind: "selected", notes: note ? [note] : [] }
        : { kind: "vault", current: note };

  const ask = (text: string) => {
    const question = text.trim();
    if (!question || !note) return;
    setInput("");
    push({ id: `u-${Date.now()}`, role: "user", content: question });
    const history = messages
      .slice(-8)
      .map((item) => ({ role: item.role, content: item.content }));
    void run(async (signal) => {
      const result = await chatWithAI({
        scope,
        question,
        history,
        signal,
        onProgress: setProgress
      });
      push({
        id: `a-${Date.now()}`,
        role: "assistant",
        content: result.text,
        segments: result.segments,
        sources: result.sources,
        unknown: result.unknownCitations,
        truncated: result.truncated,
        retrieval: scope.kind === "vault" ? result.retrieval : undefined
      });
    });
  };

  const act = (kind: "summarize" | "reflect") =>
    void run(async (signal) => {
      let result: AIResult;
      if (kind === "summarize") {
        result = await summarizeNote(note as Note, signal);
      } else {
        // Older notes are only consulted when the user allowed vault access.
        const related =
          access === "vault"
            ? (
                await retrieveNotes(
                  note?.title || note?.headline || "",
                  { exclude: new Set([noteId]), signal, onProgress: setProgress }
                )
              ).contexts
            : [];
        result = await reflectNote(note as Note, related, signal);
      }
      push({
        id: `a-${Date.now()}`,
        role: "assistant",
        content: result.text,
        segments: result.segments,
        sources: result.sources,
        unknown: result.unknownCitations,
        truncated: result.truncated,
        retrieval: kind === "reflect" ? result.retrieval : undefined
      });
    });

  const openSource = async (sourceNoteId: string) => {
    onClose(false);
    // openSession focuses an existing tab for the note or opens a new one.
    await useEditorStore.getState().openSession(sourceNoteId);
  };

  const copy = (message: Message) => {
    navigator.clipboard.writeText(message.content).catch(() => undefined);
    showToast("success", strings.aiCopied());
  };

  const insert = (message: Message) =>
    void (async () => {
      const appended = await appendToNote(note as Note, message.content);
      showToast(
        appended ? "success" : "info",
        appended ? strings.aiInserted() : strings.aiNoteOpenInEditor()
      );
    })();

  const createNote = (message: Message) =>
    void (async () => {
      await createNoteFromAI(note?.title || strings.aiAction(), message.content);
      onClose(false);
      showToast("success", strings.aiNoteCreated());
    })();

  const actions = (message: Message) => (
    <Flex sx={{ gap: 1, mt: 1, flexWrap: "wrap" }}>
      <Button variant="anchor" sx={{ p: 0, fontSize: "subBody" }} onClick={() => copy(message)}>
        {strings.aiCopy()}
      </Button>
      <Button variant="anchor" sx={{ p: 0, fontSize: "subBody" }} onClick={() => insert(message)}>
        {strings.aiInsertNote()}
      </Button>
      <Button variant="anchor" sx={{ p: 0, fontSize: "subBody" }} onClick={() => createNote(message)}>
        {strings.aiCreateNote()}
      </Button>
    </Flex>
  );

  const clearConversation = () => {
    void deleteChat(`note:${noteId}`);
    setMessages([]);
  };

  const canSelect = access !== "note";
  const noteAvailable = !!note;

  return (
    <Dialog
      isOpen
      width={"640px"}
      title={`${strings.aiAction()} — ${scopeLabel(scope)}`}
      description={
        local ? strings.aiContextLocal() : strings.aiContextRemote()
      }
      onClose={() => onClose(false)}
    >
      <Flex sx={{ flexDirection: "column", gap: 2, minHeight: 200 }}>
        {!configured ? (
          <>
            <Text variant="body">{strings.aiNotConfigured()}</Text>
            <Flex>
              <Button
                variant="primary"
                onClick={() => {
                  onClose(false);
                  void import("./settings").then(({ SettingsDialog }) =>
                    SettingsDialog.show({ activeSection: "ai" })
                  );
                }}
              >
                {strings.aiOpenSettings()}
              </Button>
            </Flex>
          </>
        ) : excluded ? (
          <>
            <Text variant="body">{strings.aiErrors.excludedFromAI()}</Text>
            <Flex>
              <Button
                variant="secondary"
                onClick={() =>
                  void setExcludedFromAI(noteId, false).then(() => setExcluded(false))
                }
              >
                {strings.aiIncludedToggle()}
              </Button>
            </Flex>
          </>
        ) : (
          <>
            <Flex sx={{ gap: 1, flexWrap: "wrap" }}>
              {(["note", "selected", "vault"] as const).map((level) => (
                <Button
                  key={level}
                  variant={scopeKind === level ? "primary" : "secondary"}
                  disabled={
                    busy ||
                    (level !== "note" && !canSelect) ||
                    (level === "vault" && access !== "vault")
                  }
                  onClick={() => setScopeKind(level)}
                >
                  {level === "note"
                    ? strings.aiContextThisNote()
                    : level === "selected"
                      ? strings.aiContextSelected(1)
                      : strings.aiContextVault()}
                </Button>
              ))}
            </Flex>

            <Flex sx={{ gap: 1, flexWrap: "wrap" }}>
              <Button variant="secondary" disabled={busy || !noteAvailable} onClick={() => act("summarize")}>
                {strings.aiSummarize()}
              </Button>
              <Button variant="secondary" disabled={busy || !noteAvailable} onClick={() => act("reflect")}>
                {strings.aiReflect()}
              </Button>
              {messages.length ? (
                <Button variant="anchor" sx={{ p: 0 }} onClick={clearConversation}>
                  {strings.aiClearConversation()}
                </Button>
              ) : null}
            </Flex>

            <FlexScrollContainer
              id="ai-dialog-scroll"
              style={{ maxHeight: 320 }}
              scrollRef={scrollRef}
            >
              <Flex sx={{ flexDirection: "column", gap: 2, p: 1 }}>
                {messages.length ? (
                  messages.map((message) =>
                    message.role === "user" ? (
                      <Flex
                        key={message.id}
                        sx={{
                          alignSelf: "flex-end",
                          maxWidth: "85%",
                          bg: "background-secondary",
                          borderRadius: "default",
                          p: 2
                        }}
                      >
                        <Text variant="body" sx={{ whiteSpace: "pre-wrap" }}>
                          {message.content}
                        </Text>
                      </Flex>
                    ) : (
                      <Flex
                        key={message.id}
                        sx={{ flexDirection: "column", gap: 1, alignItems: "flex-start" }}
                      >
                        <Flex sx={{ flexWrap: "wrap", alignItems: "center", columnGap: 1 }}>
                          {(message.segments || [
                            { type: "text", text: message.content } as Segment
                          ]).map((segment, index) =>
                            segment.type === "text" ? (
                              <Text key={index} variant="body" sx={{ whiteSpace: "pre-wrap" }}>
                                {segment.text}
                              </Text>
                            ) : (
                              <Flex key={index} sx={{ gap: 1, flexWrap: "wrap" }}>
                                {segment.ids.map((id) => {
                                  const item = message.sources?.find(
                                    (source) => source.id === id
                                  );
                                  return item ? (
                                    <Button
                                      key={id}
                                      variant="anchor"
                                      sx={{ p: 0, fontSize: "subBody" }}
                                      onClick={() => void openSource(item.noteId)}
                                    >
                                      {item.title || strings.untitled()}
                                    </Button>
                                  ) : null;
                                })}
                              </Flex>
                            )
                          )}
                        </Flex>
                        {message.unknown?.length ? (
                          <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
                            {strings.aiUnknownCitations(message.unknown.length)}
                          </Text>
                        ) : null}
                        {message.truncated ? (
                          <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
                            {strings.aiTruncated()}
                          </Text>
                        ) : null}
                        {message.retrieval && message.retrieval !== "none" ? (
                          <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
                            {strings.aiSourcesUsed(
                              message.sources?.length || 0,
                              message.retrieval === "semantic"
                                ? strings.aiRetrievalSemantic()
                                : message.retrieval === "keyword"
                                  ? strings.aiRetrievalKeyword()
                                  : strings.aiRetrievalRelated()
                            )}
                          </Text>
                        ) : null}
                        {actions(message)}
                      </Flex>
                    )
                  )
                ) : (
                  <Flex sx={{ flexDirection: "column", gap: 1 }}>
                    <Text variant="body" sx={{ color: "paragraph-secondary" }}>
                      {strings.aiEmptyState()}
                    </Text>
                    {SUGGESTIONS().map((suggestion) => (
                      <Button
                        key={suggestion}
                        variant="secondary"
                        sx={{ textAlign: "left", justifyContent: "flex-start" }}
                        onClick={() => ask(suggestion)}
                      >
                        {suggestion}
                      </Button>
                    ))}
                  </Flex>
                )}
                {busy ? (
                  <Flex sx={{ alignItems: "center", gap: 2 }}>
                    <Text variant="body" sx={{ flex: 1 }}>
                      {progress || strings.aiThinking()}
                    </Text>
                    <Button variant="anchor" sx={{ p: 0 }} onClick={() => abort.current?.abort()}>
                      {strings.aiCancel()}
                    </Button>
                  </Flex>
                ) : null}
              </Flex>
            </FlexScrollContainer>

            {error ? (
              <Text variant="body" sx={{ color: "error" }}>
                {error}
              </Text>
            ) : null}

            <Flex sx={{ gap: 2, alignItems: "center" }}>
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={strings.aiAskPlaceholder()}
                disabled={busy}
                onKeyDown={(e) => {
                  if (e.key === "Enter") ask(input);
                }}
                sx={{ flex: 1 }}
              />
              <Button
                variant="primary"
                disabled={busy || !input.trim()}
                onClick={() => ask(input)}
              >
                {strings.aiSend()}
              </Button>
            </Flex>
            <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
              {strings.aiInterpretation()}
            </Text>
          </>
        )}
      </Flex>
    </Dialog>
  );
});
