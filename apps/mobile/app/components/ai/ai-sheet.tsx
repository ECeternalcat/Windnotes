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
import React, { useEffect, useRef, useState } from "react";
import { ActionSheetRef } from "react-native-actions-sheet";
import { ActivityIndicator, ScrollView, TextInput, View } from "react-native";
import { RefObject } from "react";
import Clipboard from "@react-native-clipboard/clipboard";
import { Note } from "@notesnook/core";
import { strings } from "@notesnook/intl";
import { useThemeColors } from "@notesnook/theme";
import { getFormattedDate } from "@notesnook/common";
import { AIError, type ChatTurn, type Segment, type Source } from "@windnotes/ai";
import { Dialog } from "../../components/dialog";
import DialogHeader from "../../components/dialog/dialog-header";
import SheetProvider from "../../components/sheet-provider";
import Seperator from "../../components/ui/seperator";
import Paragraph from "../../components/ui/typography/paragraph";
import { Button } from "../../components/ui/button";
import { Pressable } from "../../components/ui/pressable";
import { db } from "../../common/database";
import { presentSheet, ToastManager } from "../../services/event-manager";
import Navigation from "../../services/navigation";
import {
  aiErrorMessage,
  appendToNote,
  assertAIUnlocked,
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
} from "../../services/ai/service";
import { getAISettings, isLocalAI, type AIAccessLevel } from "../../services/ai/config";
import { openNote } from "../list-items/note/wrapper";
import { AppFontSize } from "../../utils/size";
import { DefaultAppStyles } from "../../utils/styles";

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

function CitationChip({ source, onOpen }: { source: Source; onOpen: (noteId: string) => void }) {
  const { colors } = useThemeColors();
  const date = source.dateEdited ? getFormattedDate(source.dateEdited, "date") : "";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${source.title}${date ? ` · ${date}` : ""}`}
      type="secondary"
      style={{ borderRadius: 100, paddingHorizontal: 8, paddingVertical: 2, maxWidth: "100%", flexShrink: 1 }}
      onPress={() => onOpen(source.noteId)}
    >
      <Paragraph
        color={colors.primary.accent}
        size={AppFontSize.xs}
        numberOfLines={1}
        style={{ flexShrink: 1 }}
      >
        {source.title || strings.untitled()}
        {date ? ` · ${date}` : ""}
      </Paragraph>
    </Pressable>
  );
}

function AssistantMessage({ message, onOpen, actions }: {
  message: Message;
  onOpen: (noteId: string) => void;
  actions: (message: Message) => React.ReactNode;
}) {
  const { colors } = useThemeColors();
  const segments: Segment[] = message.segments || [{ type: "text", text: message.content }];
  const sourceOf = (id: string) => message.sources?.find((item) => item.id === id);
  return (
    <View style={{ alignSelf: "flex-start", width: "100%", gap: 6 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center" }}>
        {segments.map((segment, index) =>
          segment.type === "text" ? (
            <Paragraph key={index}>{segment.text}</Paragraph>
          ) : (
            <View key={index} style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
              {segment.ids.map((id) => {
                const item = sourceOf(id);
                return item ? <CitationChip key={id} source={item} onOpen={onOpen} /> : null;
              })}
            </View>
          )
        )}
      </View>
      {message.unknown?.length ? (
        <Paragraph color={colors.secondary.paragraph} size={AppFontSize.xs}>
          {strings.aiUnknownCitations(message.unknown.length)}
        </Paragraph>
      ) : null}
      {message.truncated ? (
        <Paragraph color={colors.secondary.paragraph} size={AppFontSize.xs}>
          {strings.aiTruncated()}
        </Paragraph>
      ) : null}
      {message.retrieval && message.retrieval !== "none" ? (
        <Paragraph color={colors.secondary.paragraph} size={AppFontSize.xs}>
          {strings.aiSourcesUsed(
            message.sources?.length || 0,
            message.retrieval === "semantic"
              ? strings.aiRetrievalSemantic()
              : message.retrieval === "keyword"
                ? strings.aiRetrievalKeyword()
                : strings.aiRetrievalRelated()
          )}
        </Paragraph>
      ) : null}
      {actions(message)}
    </View>
  );
}

function AiSheet({ note, close, fwdRef }: { note: Note; close?: () => void; fwdRef?: RefObject<ActionSheetRef> }) {
  const { colors } = useThemeColors();
  const [scopeKind, setScopeKind] = useState<ScopeKind>("note");
  const [picked, setPicked] = useState<Note[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Note[]>([]);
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
  const scroll = useRef<ScrollView>(null);
  const chatId = useRef(`note:${note.id}`);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const [settings, isExcluded] = await Promise.all([getAISettings(), isExcludedFromAI(note.id)]);
        if (cancelled) return;
        setConfigured(!!settings.baseUrl.trim() && !!settings.model.trim());
        setLocal(isLocalAI(settings));
        setAccess(settings.access);
        setExcluded(isExcluded);
        const saved = await loadChat(chatId.current);
        if (!cancelled && saved?.turns) {
          setMessages(saved.turns.map((turn, index) => ({ id: `saved-${index}`, ...turn })));
        }
      } catch {
        /* keep defaults */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [note.id]);

  useEffect(() => () => abort.current?.abort(), []);

  const push = (message: Message) => {
    setMessages((previous) => {
      const next = [...previous, message];
      void saveChat({
        id: chatId.current,
        noteId: note.id,
        title: note.title,
        // Only the raw question and answer are persisted; citations are
        // recomputed from the sources of each new request.
        turns: next.map((item) => ({ role: item.role, content: item.content }) as ChatTurn),
        updated: Date.now()
      }).catch(() => undefined);
      return next;
    });
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  };

  const run = async (operation: (signal: AbortSignal) => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setProgress("");
    const controller = new AbortController();
    abort.current = controller;
    try {
      assertAIUnlocked();
      await operation(controller.signal);
    } catch (e) {
      if (!(e instanceof AIError && e.code === "cancelled")) setError(aiErrorMessage(e));
    } finally {
      abort.current = undefined;
      setBusy(false);
      setProgress("");
    }
  };

  const scope: AIChatScope =
    scopeKind === "note"
      ? { kind: "note", note }
      : scopeKind === "selected"
        ? { kind: "selected", notes: picked }
        : { kind: "vault", current: note };

  const ask = (text: string) => {
    const question = text.trim();
    if (!question) return;
    setInput("");
    push({ id: `u-${Date.now()}`, role: "user", content: question });
    const history = messages.slice(-8).map((item) => ({ role: item.role, content: item.content }));
    void run(async (signal) => {
      const result = await chatWithAI({ scope, question, history, signal, onProgress: setProgress });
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
        result = await summarizeNote(note, signal);
      } else {
        // Older notes are only consulted when the user allowed vault access.
        const related =
          access === "vault"
            ? (
                await retrieveNotes(note.title || note.headline || "", {
                  exclude: new Set([note.id]),
                  signal,
                  onProgress: setProgress
                })
              ).contexts
            : [];
        result = await reflectNote(note, related, signal);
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

  const search = async (text: string) => {
    setQuery(text);
    if (!text.trim()) {
      setResults([]);
      return;
    }
    const found = await db.lookup.notes(text).items(30);
    setResults(found.filter((item): item is Note => !!item && item.type === "note"));
  };

  const togglePick = (item: Note) =>
    setPicked((previous) =>
      previous.some((entry) => entry.id === item.id)
        ? previous.filter((entry) => entry.id !== item.id)
        : [...previous, item]
    );

  const openSource = async (noteId: string) => {
    const item = await db.notes.note(noteId);
    if (!item) return;
    close?.();
    await openNote(item as Note, false, true);
  };

  const copy = (message: Message) => {
    Clipboard.setString(message.content);
    ToastManager.show({ heading: strings.aiCopied(), type: "success" });
  };

  const insert = (message: Message) =>
    void (async () => {
      const appended = await appendToNote(note, message.content);
      if (appended) {
        ToastManager.show({ heading: strings.aiInserted(), type: "success" });
      } else {
        Clipboard.setString(message.content);
        ToastManager.show({ heading: strings.aiNoteOpenInEditor(), type: "info" });
      }
    })();

  const createNote = (message: Message) =>
    void (async () => {
      const id = await createNoteFromAI(note.title || strings.aiAction(), message.content);
      close?.();
      if (id) Navigation.queueRoutesForUpdate("Notes");
      ToastManager.show({ heading: strings.aiNoteCreated(), type: "success" });
    })();

  const actions = (message: Message) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
      <Button title={strings.aiCopy()} type="plain" height={32} fontSize={AppFontSize.xs} onPress={() => copy(message)} />
      <Button title={strings.aiInsertNote()} type="plain" height={32} fontSize={AppFontSize.xs} onPress={() => insert(message)} />
      <Button title={strings.aiCreateNote()} type="plain" height={32} fontSize={AppFontSize.xs} onPress={() => createNote(message)} />
    </View>
  );

  const clearConversation = () => {
    void deleteChat(chatId.current);
    setMessages([]);
    setPickerOpen(false);
    setPicked([]);
  };

  const canSelect = access !== "note";
  const inputStyle = {
    borderWidth: 1,
    borderColor: colors.primary.border,
    color: colors.primary.paragraph,
    borderRadius: 10,
    paddingHorizontal: 12
  };

  return (
    <View style={{ paddingBottom: 20 }}>
      <SheetProvider context="ai" />
      <Dialog context="local" />
      <DialogHeader
        title={strings.aiAction()}
        titlePart={scopeLabel(scope)}
        padding={12}
        button={
          messages.length
            ? { title: strings.aiClearConversation(), type: "secondary", onPress: clearConversation }
            : undefined
        }
      />
      <Seperator />
      <View style={{ paddingHorizontal: DefaultAppStyles.GAP, gap: 10 }}>
        <Paragraph color={colors.secondary.paragraph} size={AppFontSize.xs}>
          {local ? strings.aiContextLocal() : strings.aiContextRemote()}
        </Paragraph>

        {!configured ? (
          <>
            <Paragraph>{strings.aiNotConfigured()}</Paragraph>
            <Button
              title={strings.aiOpenSettings()}
              type="accent"
              onPress={() => {
                fwdRef?.current?.hide();
                Navigation.openAISettings();
              }}
            />
          </>
        ) : excluded && scopeKind === "note" ? (
          <>
            <Paragraph>{strings.aiErrors.excludedFromAI()}</Paragraph>
            <Button
              title={strings.aiIncludedToggle()}
              type="secondary"
              onPress={() => void setExcludedFromAI(note.id, false).then(() => setExcluded(false))}
            />
          </>
        ) : (
          <>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {(["note", "selected", "vault"] as const).map((level) => (
                <Button
                  key={level}
                  title={
                    level === "note"
                      ? strings.aiContextThisNote()
                      : level === "selected"
                        ? strings.aiContextSelected(picked.length)
                        : strings.aiContextVault()
                  }
                  type={scopeKind === level ? "accent" : "secondary"}
                  disabled={busy || (level !== "note" && !canSelect) || (level === "vault" && access !== "vault")}
                  onPress={() => {
                    setScopeKind(level);
                    if (level === "selected") setPickerOpen(true);
                  }}
                />
              ))}
            </View>
            {scopeKind === "selected" && pickerOpen ? (
              <View style={{ gap: 8 }}>
                <TextInput
                  value={query}
                  onChangeText={(text) => void search(text)}
                  placeholder={strings.aiPickNotesPlaceholder()}
                  placeholderTextColor={colors.secondary.paragraph}
                  autoCorrect={false}
                  style={{ ...inputStyle, minHeight: 44 }}
                />
                <ScrollView style={{ maxHeight: 220 }} keyboardShouldPersistTaps="handled">
                  {picked.map((item) => (
                    <Pressable key={item.id} type="secondary" style={{ flexDirection: "row", paddingVertical: 10 }} onPress={() => togglePick(item)}>
                      <Paragraph size={AppFontSize.sm} style={{ flex: 1 }} numberOfLines={1}>
                        {item.title || strings.untitled()}
                      </Paragraph>
                      <Paragraph size={AppFontSize.xs} color={colors.primary.accent}>
                        {strings.aiRemove()}
                      </Paragraph>
                    </Pressable>
                  ))}
                  {results
                    .filter((item) => !picked.some((entry) => entry.id === item.id))
                    .map((item) => (
                      <Pressable key={item.id} type="transparent" style={{ flexDirection: "row", paddingVertical: 10 }} onPress={() => togglePick(item)}>
                        <Paragraph size={AppFontSize.sm} style={{ flex: 1 }} numberOfLines={1}>
                          {item.title || strings.untitled()}
                        </Paragraph>
                        <Paragraph size={AppFontSize.xs} color={colors.primary.accent}>
                          {strings.aiAdd()}
                        </Paragraph>
                      </Pressable>
                    ))}
                </ScrollView>
                <Button title={strings.aiDoneAdding()} type="secondary" onPress={() => setPickerOpen(false)} />
              </View>
            ) : null}

            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              <Button title={strings.aiSummarize()} type="secondary" disabled={busy} onPress={() => act("summarize")} />
              <Button title={strings.aiReflect()} type="secondary" disabled={busy} onPress={() => act("reflect")} />
            </View>

            <ScrollView
              ref={scroll}
              style={{ maxHeight: 320 }}
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
            >
              <View style={{ gap: 12, paddingVertical: 8 }}>
                {messages.length ? (
                  messages.map((message) =>
                    message.role === "user" ? (
                      <View
                        key={message.id}
                        style={{ alignSelf: "flex-end", maxWidth: "85%", backgroundColor: colors.secondary.background, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8 }}
                      >
                        <Paragraph>{message.content}</Paragraph>
                      </View>
                    ) : (
                      <AssistantMessage key={message.id} message={message} onOpen={openSource} actions={actions} />
                    )
                  )
                ) : (
                  <View style={{ gap: 6 }}>
                    <Paragraph color={colors.secondary.paragraph} size={AppFontSize.sm}>
                      {strings.aiEmptyState()}
                    </Paragraph>
                    {SUGGESTIONS().map((suggestion) => (
                      <Pressable
                        key={suggestion}
                        type="secondary"
                        style={{ borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8 }}
                        onPress={() => ask(suggestion)}
                      >
                        <Paragraph size={AppFontSize.sm}>{suggestion}</Paragraph>
                      </Pressable>
                    ))}
                  </View>
                )}
                {busy ? (
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
                    <ActivityIndicator size={AppFontSize.lg} color={colors.primary.accent} />
                    <Paragraph style={{ flex: 1 }}>{progress || strings.aiThinking()}</Paragraph>
                    <Button title={strings.aiCancel()} type="plain" onPress={() => abort.current?.abort()} />
                  </View>
                ) : null}
              </View>
            </ScrollView>

            {error ? <Paragraph accessibilityLiveRegion="polite">{error}</Paragraph> : null}

            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
              <TextInput
                value={input}
                onChangeText={setInput}
                multiline
                placeholder={strings.aiAskPlaceholder()}
                placeholderTextColor={colors.secondary.paragraph}
                style={{ ...inputStyle, flex: 1, minHeight: 44, maxHeight: 120, paddingTop: 12 }}
              />
              <Button title={strings.aiSend()} type="accent" disabled={busy || !input.trim()} onPress={() => ask(input)} />
            </View>
            <Paragraph color={colors.secondary.paragraph} size={AppFontSize.xs}>
              {strings.aiInterpretation()}
            </Paragraph>
          </>
        )}
      </View>
    </View>
  );
}

AiSheet.present = (note: Note) => {
  presentSheet({
    component: (ref, close) => <AiSheet fwdRef={ref} close={close} note={note} />
  });
};

export default AiSheet;
