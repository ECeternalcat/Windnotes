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

import { Button, Flex, Text } from "@theme-ui/components";
import { type AIModelInfo } from "@windnotes/ai";
import { strings } from "@notesnook/intl";
import { useEffect, useRef, useState } from "react";
import { ErrorText } from "../../../components/error-text";
import Field from "../../../components/field";
import { ConfirmDialog } from "../../confirm";
import {
  clearAICredentials,
  DEFAULT_LOCAL_BASE_URL,
  getAISettings,
  hasStoredAIApiKey,
  isAIKeyStorageAvailable,
  isLocalAI,
  saveAIApiKey,
  saveAISettings,
  type AISettings
} from "../../../services/ai/config";
import {
  clearIndex,
  getIndexStats,
  updateIndex,
  type IndexStats
} from "../../../services/ai/index-store";
import {
  aiErrorMessage,
  clearAIChats,
  getExcludedNoteIds,
  getEmbeddingSource,
  listModels,
  resetAISettings,
  setExcludedFromAI
} from "../../../services/ai/service";
import { showToast } from "../../../utils/toast";

export function AIConfiguration() {
  const [settings, setSettings] = useState<AISettings>();
  const [apiKey, setApiKey] = useState("");
  const [hasStoredKey, setHasStoredKey] = useState(false);
  const [keyStorage, setKeyStorage] = useState(true);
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
    const [loaded, stored, indexStats, excludedIds] = await Promise.all([
      getAISettings(),
      hasStoredAIApiKey(),
      getIndexStats(),
      getExcludedNoteIds()
    ]);
    if (!mounted.current) return;
    setSettings(loaded);
    setHasStoredKey(stored);
    setExcluded(excludedIds.size);
  };

  useEffect(() => {
    void (async () => {
      const available = await isAIKeyStorageAvailable().catch(() => false);
      if (mounted.current) setKeyStorage(available);
      await refresh();
    })();
  }, []);

  const run = async (operation: () => Promise<void>, success?: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await operation();
      if (success) showToast("success", success);
    } catch (e) {
      if (mounted.current) setError(aiErrorMessage(e));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  if (!settings) return null;

  const update = (patch: Partial<AISettings>) =>
    setSettings({ ...settings, ...patch });

  const save = () =>
    run(async () => {
      if (settings.provider === "remote" && apiKey.trim()) {
        if (!(await saveAIApiKey(apiKey))) {
          if (!keyStorage)
            throw new Error(strings.aiKeyStorageUnavailable());
          throw new Error(strings.aiErrors.invalidConfiguration());
        }
      }
      await saveAISettings({
        ...settings,
        baseUrl: settings.baseUrl.trim(),
        model: settings.model.trim()
      });
      setApiKey("");
      await refresh();
    }, strings.aiSaved());

  const loadModels = (target: "model" | "embedding") =>
    run(async () => {
      const list = await listModels(
        { ...settings, baseUrl: settings.baseUrl.trim() },
        apiKey
      );
      if (!list.length) throw new Error(strings.aiErrors.invalidResponse());
      setModels(list);
      setPicking(target);
    });

  const testConnection = () =>
    run(async () => {
      const list = await listModels(
        { ...settings, baseUrl: settings.baseUrl.trim() },
        apiKey
      );
      if (!list.length) throw new Error(strings.aiErrors.invalidResponse());
      showToast(
        "success",
        strings.aiTestSuccess(
          list.length,
          settings.model.trim() || list[0].id
        )
      );
    });

  const rebuildIndex = () =>
    run(async () => {
      const embedding = await getEmbeddingSource();
      if (!embedding) throw new Error(strings.aiErrors.embeddingUnavailable());
      const excludedIds = await getExcludedNoteIds();
      const result = await updateIndex(
        embedding,
        (id) => excludedIds.has(id),
        (done, total) => {
          if (mounted.current)
            setProgress(strings.aiIndexProgress(done, total));
        }
      );
      setProgress("");
      await refresh();
      showToast("success", strings.aiIndexUpdated(result.indexed));
    });

  const confirm = (
    title: string,
    message: string,
    action: () => Promise<void>,
    done: string,
    after?: () => void
  ) =>
    void (async () => {
      const result = await ConfirmDialog.show({
        title,
        message,
        positiveButtonText: strings.confirm(),
        negativeButtonText: strings.cancel()
      });
      if (!result) return;
      try {
        await action();
      } catch (e) {
        showToast("error", aiErrorMessage(e));
        return;
      }
      showToast("success", done);
      after?.();
    })();

  const local = isLocalAI(settings);
  const canSave = !!settings.baseUrl.trim() && !!settings.model.trim();

  return (
    <Flex sx={{ flexDirection: "column", gap: 2 }}>
      <Text variant="body">{strings.aiSettingsDesc()}</Text>
      <ErrorText error={error} />

      <Text variant="subBody" sx={{ fontWeight: "medium" }}>
        {strings.aiProvider()}
      </Text>
      <Flex sx={{ gap: 1, flexWrap: "wrap" }}>
        <Button
          variant={settings.provider === "remote" ? "primary" : "secondary"}
          disabled={busy}
          onClick={() =>
            update({ provider: "remote", baseUrl: local ? "" : settings.baseUrl })
          }
        >
          {strings.aiProviderRemote()}
        </Button>
        <Button
          variant={settings.provider === "local" ? "primary" : "secondary"}
          disabled={busy}
          onClick={() =>
            update({
              provider: "local",
              baseUrl: settings.baseUrl || DEFAULT_LOCAL_BASE_URL
            })
          }
        >
          {strings.aiProviderLocal()}
        </Button>
      </Flex>
      <Field
        label={strings.aiEndpoint()}
        placeholder={
          settings.provider === "local"
            ? DEFAULT_LOCAL_BASE_URL
            : "https://api.example.com/v1"
        }
        defaultValue={settings.baseUrl}
        disabled={busy}
        onChange={(e) => update({ baseUrl: e.target.value })}
      />
      <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
        {settings.provider === "local" ? strings.aiLocalNote() : strings.aiRemoteNote()}
      </Text>

      {settings.provider === "remote" ? (
        <>
          <Field
            label={strings.aiApiKey()}
            type="password"
            placeholder={
              hasStoredKey ? strings.aiApiKeySaved() : "sk-…"
            }
            value={apiKey}
            disabled={busy}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
            {keyStorage ? strings.aiApiKeyNote() : strings.aiKeyStorageUnavailable()}
          </Text>
          {hasStoredKey && !apiKey ? (
            <Flex>
              <Button
                variant="anchor"
                sx={{ p: 0 }}
                disabled={busy}
                onClick={() =>
                  void run(() => clearAICredentials().then(refresh))
                }
              >
                {strings.aiRemoveApiKey()}
              </Button>
            </Flex>
          ) : null}
        </>
      ) : null}

      <Field
        label={strings.aiModel()}
        placeholder={strings.aiModelPlaceholder()}
        defaultValue={settings.model}
        disabled={busy}
        onChange={(e) => update({ model: e.target.value })}
      />
      <Flex sx={{ gap: 1, flexWrap: "wrap" }}>
        <Button
          variant="secondary"
          disabled={busy || !settings.baseUrl.trim()}
          onClick={() => loadModels("model")}
        >
          {strings.aiLoadModels()}
        </Button>
        {picking === "model" && models
          ? models.slice(0, 40).map((model) => (
              <Button
                key={model.id}
                variant={settings.model === model.id ? "primary" : "secondary"}
                onClick={() => {
                  update({ model: model.id });
                  setPicking(undefined);
                }}
              >
                {model.label || model.id}
              </Button>
            ))
          : null}
      </Flex>

      <Text variant="subBody" sx={{ fontWeight: "medium" }}>
        {strings.aiEmbeddingModel()}
      </Text>
      <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
        {strings.aiEmbeddingModelDesc()}
      </Text>
      <Field
        placeholder={strings.aiModelPlaceholder()}
        defaultValue={settings.embeddingModel || ""}
        disabled={busy}
        onChange={(e) => update({ embeddingModel: e.target.value.trim() || undefined })}
      />
      <Flex sx={{ gap: 1, flexWrap: "wrap" }}>
        <Button
          variant="secondary"
          disabled={busy || !settings.baseUrl.trim()}
          onClick={() => loadModels("embedding")}
        >
          {strings.aiLoadModels()}
        </Button>
        {picking === "embedding" && models
          ? models.slice(0, 40).map((model) => (
              <Button
                key={model.id}
                variant={
                  settings.embeddingModel === model.id ? "primary" : "secondary"
                }
                onClick={() => {
                  update({ embeddingModel: model.id });
                  setPicking(undefined);
                }}
              >
                {model.label || model.id}
              </Button>
            ))
          : null}
      </Flex>

      <Flex sx={{ gap: 2, alignItems: "center" }}>
        <Button
          variant="secondary"
          disabled={busy || !settings.baseUrl.trim()}
          onClick={testConnection}
        >
          {strings.aiTestConnection()}
        </Button>
        <Button variant="primary" disabled={busy || !canSave} onClick={save}>
          {strings.aiSave()}
        </Button>
      </Flex>

      <Text variant="subBody" sx={{ fontWeight: "medium" }}>
        {strings.aiAccess()}
      </Text>
      <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
        {strings.aiAccessDesc()}
      </Text>
      <Flex sx={{ gap: 1, flexWrap: "wrap" }}>
        {(["note", "selected", "vault"] as const).map((level) => (
          <Button
            key={level}
            variant={settings.access === level ? "primary" : "secondary"}
            disabled={busy}
            onClick={() =>
              void run(() =>
                saveAISettings({ ...settings, access: level }).then(refresh)
              )
            }
          >
            {level === "note"
              ? strings.aiAccessNote()
              : level === "selected"
                ? strings.aiAccessSelected()
                : strings.aiAccessVault()}
          </Button>
        ))}
      </Flex>

      <Text variant="subBody" sx={{ fontWeight: "medium" }}>
        {strings.aiIndex()}
      </Text>
      {progress ? <Text variant="subBody">{progress}</Text> : null}
      <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
        {stats?.notes
          ? strings.aiIndexStats(stats.notes, stats.chunks)
          : strings.aiIndexEmpty()}
      </Text>
      {!settings.embeddingModel ? (
        <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
          {strings.aiIndexNeedsEmbedding()}
        </Text>
      ) : null}
      <Flex sx={{ gap: 2, alignItems: "center", flexWrap: "wrap" }}>
        <Button
          variant="secondary"
          disabled={busy || !settings.embeddingModel}
          onClick={rebuildIndex}
        >
          {strings.aiIndexRebuild()}
        </Button>
        <Button
          variant="anchor"
          sx={{ p: 0 }}
          disabled={busy || !stats?.notes}
          onClick={() =>
            confirm(
              strings.aiIndexClear(),
              strings.aiIndexClearDesc(),
              clearIndex,
              strings.aiIndexCleared(),
              () => void refresh()
            )
          }
        >
          {strings.aiIndexClear()}
        </Button>
      </Flex>

      <Text variant="subBody" sx={{ fontWeight: "medium" }}>
        {strings.aiPrivacy()}
      </Text>
      <Text variant="subBody" sx={{ color: "paragraph-secondary" }}>
        {strings.aiExcludedNotesDesc(excluded)}
      </Text>
      {excluded ? (
        <Flex>
          <Button
            variant="anchor"
            sx={{ p: 0 }}
            disabled={busy}
            onClick={() =>
              confirm(
                strings.aiClearExclusions(),
                strings.aiClearExclusionsDesc(),
                async () => {
                  for (const id of await getExcludedNoteIds())
                    await setExcludedFromAI(id, false);
                },
                strings.done(),
                () => void refresh()
              )
            }
          >
            {strings.aiClearExclusions()}
          </Button>
        </Flex>
      ) : null}
      <Flex>
        <Button
          variant="anchor"
          sx={{ p: 0 }}
          disabled={busy}
          onClick={() =>
            confirm(
              strings.aiClearChats(),
              strings.aiClearChatsDesc(),
              clearAIChats,
              strings.aiChatsCleared()
            )
          }
        >
          {strings.aiClearChats()}
        </Button>
      </Flex>
      <Flex>
        <Button
          variant="errorSecondary"
          disabled={busy}
          onClick={() =>
            confirm(
              strings.aiResetSettings(),
              strings.aiResetSettingsDesc(),
              resetAISettings,
              strings.aiSettingsReset(),
              () => void refresh()
            )
          }
        >
          {strings.aiResetSettings()}
        </Button>
      </Flex>
    </Flex>
  );
}
