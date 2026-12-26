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
import { ActivityIndicator, ScrollView, View } from "react-native";
import { strings } from "@notesnook/intl";
import { useThemeColors } from "@notesnook/theme";
import { type AIModelInfo } from "@windnotes/ai";
import { Button } from "../../components/ui/button";
import Input from "../../components/ui/input";
import Paragraph from "../../components/ui/typography/paragraph";
import Heading from "../../components/ui/typography/heading";
import { presentDialog } from "../../components/dialog/functions";
import { ToastManager } from "../event-manager";
import {
  clearAICredentials,
  DEFAULT_LOCAL_BASE_URL,
  getAIApiKey,
  getAISettings,
  isLocalAI,
  saveAIApiKey,
  saveAISettings
} from "./config";
import { clearIndex, getIndexStats, updateIndex, type IndexStats } from "./index-store";
import {
  aiErrorMessage,
  clearAIChats,
  getExcludedNoteIds,
  getEmbeddingSource,
  listModels,
  resetAISettings,
  setExcludedFromAI
} from "./service";

export default function AISettings() {
  const { colors } = useThemeColors();
  const [settings, setSettings] = useState<Awaited<ReturnType<typeof getAISettings>> | undefined>();
  const [apiKey, setApiKey] = useState("");
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [models, setModels] = useState<AIModelInfo[]>();
  const [picking, setPicking] = useState<"model" | "embedding">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stats, setStats] = useState<IndexStats>();
  const [progress, setProgress] = useState("");
  const [excluded, setExcluded] = useState(0);
  const mounted = useRef(true);

  useEffect(() => () => {
    mounted.current = false;
  }, []);

  const refresh = async () => {
    const [loaded, key, indexStats, excludedIds] = await Promise.all([
      getAISettings(),
      getAIApiKey(),
      getIndexStats(),
      getExcludedNoteIds()
    ]);
    if (!mounted.current) return;
    setSettings(loaded);
    setHasStoredKey(!!key);
    setStats(indexStats);
    setExcluded(excludedIds.size);
  };

  useEffect(() => {
    void refresh();
  }, []);

  const run = async (operation: () => Promise<void>, success?: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
      if (success) ToastManager.show({ heading: success, type: "success" });
    } catch (e) {
      if (mounted.current) setError(aiErrorMessage(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  if (!settings) {
    return (
      <View style={{ padding: 20 }}>
        <ActivityIndicator />
      </View>
    );
  }

  const update = (patch: Partial<typeof settings>) => setSettings({ ...settings, ...patch });

  const save = () =>
    run(async () => {
      await saveAISettings({ ...settings, baseUrl: settings.baseUrl.trim(), model: settings.model.trim() });
      await saveAIApiKey(apiKey);
      setApiKey("");
      await refresh();
    }, strings.aiSaved());

  const loadModels = (target: "model" | "embedding") =>
    run(async () => {
      const list = await listModels({ ...settings, baseUrl: settings.baseUrl.trim() }, apiKey);
      if (!list.length) throw new Error(strings.aiErrors.invalidResponse());
      setModels(list);
      setPicking(target);
    });

  const testConnection = () =>
    run(async () => {
      const list = await listModels({ ...settings, baseUrl: settings.baseUrl.trim() }, apiKey);
      if (!list.length) throw new Error(strings.aiErrors.invalidResponse());
      ToastManager.show({
        heading: strings.aiTestSuccess(list.length, settings.model.trim() || list[0].id),
        type: "success"
      });
    });

  const rebuildIndex = () =>
    run(async () => {
      const embedding = await getEmbeddingSource();
      if (!embedding) throw new Error(strings.aiErrors.embeddingUnavailable());
      const excludedIds = await getExcludedNoteIds();
      const result = await updateIndex(embedding, (id) => excludedIds.has(id), (done, total) => {
        if (mounted.current) setProgress(strings.aiIndexProgress(done, total));
      });
      setProgress("");
      await refresh();
      ToastManager.show({ heading: strings.aiIndexUpdated(result.indexed), type: "success" });
    });

  const confirm = (title: string, paragraph: string, action: () => Promise<void>, done: string, after?: () => void) =>
    presentDialog({
      context: "local",
      title,
      paragraph,
      positiveText: strings.confirm(),
      negativeText: strings.cancel(),
      positivePress: async () => {
        try {
          await action();
        } catch (e) {
          ToastManager.show({ heading: aiErrorMessage(e), type: "error" });
          return false;
        }
        ToastManager.show({ heading: done, type: "success" });
        after?.();
        return true;
      }
    });

  const local = isLocalAI(settings);
  const canSave = !!settings.baseUrl.trim() && !!settings.model.trim();

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 580, alignSelf: "center", padding: 20, gap: 12 }}>
      <Paragraph>{strings.aiSettingsDesc()}</Paragraph>
      {error ? <Paragraph accessibilityLiveRegion="polite">{error}</Paragraph> : null}

      <Heading>{strings.aiProvider()}</Heading>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        <Button
          title={strings.aiProviderRemote()}
          type={settings.provider === "remote" ? "accent" : "secondary"}
          disabled={busy}
          onPress={() => update({ provider: "remote", baseUrl: local ? "" : settings.baseUrl })}
        />
        <Button
          title={strings.aiProviderLocal()}
          type={settings.provider === "local" ? "accent" : "secondary"}
          disabled={busy}
          onPress={() => update({ provider: "local", baseUrl: settings.baseUrl || DEFAULT_LOCAL_BASE_URL })}
        />
      </View>
      <Input
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        placeholder={settings.provider === "local" ? DEFAULT_LOCAL_BASE_URL : "https://api.example.com/v1"}
        defaultValue={settings.baseUrl}
        onChangeText={(value) => update({ baseUrl: value })}
        editable={!busy}
      />
      <Paragraph>{settings.provider === "local" ? strings.aiLocalNote() : strings.aiRemoteNote()}</Paragraph>

      {settings.provider === "remote" ? (
        <>
          <Input
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry={!showKey}
            placeholder={hasStoredKey ? strings.aiApiKeySaved() : "sk-…"}
            onChangeText={setApiKey}
            editable={!busy}
            button={{
              icon: showKey ? "eye-off-outline" : "eye-outline",
              color: colors.primary.icon,
              onPress: () => setShowKey(!showKey)
            }}
          />
          <Paragraph>{strings.aiApiKeyNote()}</Paragraph>
          {hasStoredKey && !apiKey ? (
            <Button title={strings.aiRemoveApiKey()} type="plain" onPress={() => run(() => clearAICredentials().then(refresh))} disabled={busy} />
          ) : null}
        </>
      ) : null}

      <Input
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={strings.aiModelPlaceholder()}
        defaultValue={settings.model}
        onChangeText={(value) => update({ model: value })}
        editable={!busy}
        onSubmit={() => {
          void loadModels("model");
        }}
      />
      <Button title={strings.aiLoadModels()} type="secondary" onPress={() => loadModels("model")} disabled={busy || !settings.baseUrl.trim()} />
      {picking === "model" && models ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {models.slice(0, 40).map((model) => (
            <Button
              key={model.id}
              title={model.label || model.id}
              type={settings.model === model.id ? "accent" : "secondary"}
              onPress={() => {
                update({ model: model.id });
                setPicking(undefined);
              }}
            />
          ))}
        </View>
      ) : null}

      <Heading>{strings.aiEmbeddingModel()}</Heading>
      <Paragraph>{strings.aiEmbeddingModelDesc()}</Paragraph>
      <Input
        autoCapitalize="none"
        autoCorrect={false}
        placeholder={strings.aiModelPlaceholder()}
        defaultValue={settings.embeddingModel || ""}
        onChangeText={(value) => update({ embeddingModel: value.trim() || undefined })}
        editable={!busy}
      />
      <Button title={strings.aiLoadModels()} type="secondary" onPress={() => loadModels("embedding")} disabled={busy || !settings.baseUrl.trim()} />
      {picking === "embedding" && models ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
          {models.slice(0, 40).map((model) => (
            <Button
              key={model.id}
              title={model.label || model.id}
              type={settings.embeddingModel === model.id ? "accent" : "secondary"}
              onPress={() => {
                update({ embeddingModel: model.id });
                setPicking(undefined);
              }}
            />
          ))}
        </View>
      ) : null}

      <Button title={strings.aiTestConnection()} type="secondary" onPress={testConnection} disabled={busy || !settings.baseUrl.trim()} />
      <Button title={strings.aiSave()} type="accent" onPress={save} disabled={busy || !canSave} />

      <Heading>{strings.aiAccess()}</Heading>
      <Paragraph>{strings.aiAccessDesc()}</Paragraph>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
        {(["note", "selected", "vault"] as const).map((level) => (
          <Button
            key={level}
            title={level === "note" ? strings.aiAccessNote() : level === "selected" ? strings.aiAccessSelected() : strings.aiAccessVault()}
            type={settings.access === level ? "accent" : "secondary"}
            disabled={busy}
            onPress={() => run(() => saveAISettings({ ...settings, access: level }).then(refresh))}
          />
        ))}
      </View>

      <Heading>{strings.aiIndex()}</Heading>
      {progress ? <Paragraph>{progress}</Paragraph> : null}
      <Paragraph>
        {stats?.notes ? strings.aiIndexStats(stats.notes, stats.chunks) : strings.aiIndexEmpty()}
      </Paragraph>
      {!settings.embeddingModel ? <Paragraph>{strings.aiIndexNeedsEmbedding()}</Paragraph> : null}
      <Button title={strings.aiIndexRebuild()} type="secondary" onPress={rebuildIndex} disabled={busy || !settings.embeddingModel} />
      <Button
        title={strings.aiIndexClear()}
        type="plain"
        disabled={busy || !stats?.notes}
        onPress={() => confirm(strings.aiIndexClear(), strings.aiIndexClearDesc(), clearIndex, strings.aiIndexCleared(), () => void refresh())}
      />

      <Heading>{strings.aiPrivacy()}</Heading>
      <Paragraph>{strings.aiExcludedNotesDesc(excluded)}</Paragraph>
      {excluded ? (
        <Button
          title={strings.aiClearExclusions()}
          type="plain"
          disabled={busy}
          onPress={() =>
            confirm(strings.aiClearExclusions(), strings.aiClearExclusionsDesc(), async () => {
              for (const id of await getExcludedNoteIds()) await setExcludedFromAI(id, false);
            }, strings.done(), () => void refresh())
          }
        />
      ) : null}
      <Button
        title={strings.aiClearChats()}
        type="plain"
        disabled={busy}
        onPress={() => confirm(strings.aiClearChats(), strings.aiClearChatsDesc(), clearAIChats, strings.aiChatsCleared())}
      />
      <Button
        title={strings.aiResetSettings()}
        type="plain"
        disabled={busy}
        onPress={() =>
          confirm(
            strings.aiResetSettings(),
            strings.aiResetSettingsDesc(),
            resetAISettings,
            strings.aiSettingsReset(),
            () => void refresh()
          )
        }
      />
    </ScrollView>
  );
}
