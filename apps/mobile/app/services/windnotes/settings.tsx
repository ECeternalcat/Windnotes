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
import { ScrollView, TextInput, View } from "react-native";
import { useThemeColors } from "@notesnook/theme";
import { strings } from "@notesnook/intl";
import { Button } from "../../components/ui/button";
import Paragraph from "../../components/ui/typography/paragraph";
import Heading from "../../components/ui/typography/heading";
import Navigation from "../navigation";
import { ToastManager } from "../event-manager";
import { getRemoteSettings, getUnlockedVaultKey, isRemoteUnlocked, lockRemote, probeRemote, syncRemote } from "./sync";
import { isStorageProtocolAvailable, type StorageProtocol } from "./remote";
import QRCode from "react-native-qrcode-svg";
import { vaultId } from "./crypto";
import {
  approvePairingRequest, createPairingSession, destroyPairingSession,
  isPairingAvailable, pairingRequestQr, scanPairingRequest, scanPairingResponse,
  verificationCode, type PairingRequest, type PairingSession
} from "./pairing";

const protocols = ["webdav", "ftp", "sftp", "ftps"] as const;
type RemoteProbe = Awaited<ReturnType<typeof probeRemote>>;
type SetupStep =
  | { kind: "connect" }
  | { kind: "create"; remote: RemoteProbe }
  | { kind: "confirm"; verify: (passphrase: string) => Promise<void> }
  | { kind: "join"; remote: RemoteProbe };

function Field({ value, onChangeText, placeholder, secureTextEntry = false, editable }: {
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  secureTextEntry?: boolean;
  editable: boolean;
}) {
  const { colors } = useThemeColors();
  return (
    <TextInput
      accessibilityLabel={placeholder}
      value={value}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.secondary.paragraph}
      secureTextEntry={secureTextEntry}
      autoCapitalize="none"
      autoCorrect={false}
      editable={editable}
      style={{ minHeight: 48, borderWidth: 1, borderColor: colors.primary.border, color: colors.primary.paragraph, borderRadius: 10, paddingHorizontal: 14 }}
    />
  );
}

export default function RemoteVaultSettings({ onContinue, onBack }: { onContinue?: () => void; onBack?: () => void }) {
  const [protocol, setProtocol] = useState<StorageProtocol>("webdav");
  const [url, setUrl] = useState("");
  const [path, setPath] = useState("windnotes");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [hostKeyFingerprint, setFingerprint] = useState("");
  const [passphrase, setPassphrase] = useState("");
  const [step, setStep] = useState<SetupStep>({ kind: "connect" });
  const [unlocked, setUnlocked] = useState(false);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [allowPlainFtp, setAllowPlainFtp] = useState(false);
  const [receiving, setReceiving] = useState<{ session: PairingSession; qr: string }>();
  const [approval, setApproval] = useState<PairingRequest>();
  const [response, setResponse] = useState<string>();
  const sessionRef = useRef<PairingSession | undefined>(undefined);

  const clearPairing = () => {
    const session = sessionRef.current;
    sessionRef.current = undefined;
    if (session && !session.consumed) void destroyPairingSession(session).catch(() => undefined);
    setReceiving(undefined);
    setApproval(undefined);
    setResponse(undefined);
  };
  useEffect(() => () => {
    const session = sessionRef.current;
    if (session && !session.consumed) void destroyPairingSession(session).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (!receiving && !approval && !response) return;
    const expires = receiving?.session.expiresAt ?? ((approval?.createdAt ?? Date.now()) + 5 * 60_000);
    const timer = setTimeout(clearPairing, Math.min(5 * 60_000, Math.max(0, expires - Date.now())));
    return () => clearTimeout(timer);
  }, [receiving, approval, response]);

  useEffect(() => {
    let cancelled = false;
    void getRemoteSettings().then((settings) => {
      if (cancelled || !settings) return;
      setProtocol(settings.protocol);
      setUrl(settings.url);
      setPath(settings.path);
      setUsername(settings.username);
      setFingerprint(settings.hostKeyFingerprint ?? "");
      setUnlocked(isRemoteUnlocked());
    }).catch(() => {
      if (!cancelled) setError(strings.remoteStorageLoadFailed());
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, []);

  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try { await operation(); }
    catch (error) { setError(error instanceof Error ? error.message : strings.remoteStorageOperationFailed()); }
    finally { pending.current = false; setBusy(false); }
  };
  const clearSetup = () => {
    clearPairing();
    setStep({ kind: "connect" });
    setPassphrase("");
    setPassword("");
    setError("");
  };
  const markUnlocked = () => {
    clearSetup();
    setUnlocked(true);
    ToastManager.show({ heading: strings.remoteVaultVerified(), type: "success" });
  };
  const sync = () => run(async () => {
    const result = await syncRemote();
    if (result.downloaded) Navigation.queueRoutesForUpdate("Notes");
    ToastManager.show({ heading: strings.remoteSyncSummary(result.uploaded, result.downloaded, result.branches.length), type: result.branches.length ? "info" : "success" });
  });
  const connect = () => run(async () => {
    // The storage location decides the flow: an existing key file means this
    // device joins that vault; no key file means a new vault is created here.
    const remote = await probeRemote({ protocol, url, path, username, password, hostKeyFingerprint });
    setStep(remote.existingId ? { kind: "join", remote } : { kind: "create", remote });
    setPassword("");
  });
  const submitPassphrase = () => run(async () => {
    if (step.kind === "create") {
      const verify = await step.remote.create(passphrase);
      setPassphrase("");
      setStep({ kind: "confirm", verify });
    } else if (step.kind === "confirm") {
      await step.verify(passphrase);
      markUnlocked();
    } else if (step.kind === "join") {
      await step.remote.join(passphrase);
      markUnlocked();
    }
  });

  const requestPairing = () => run(async () => {
    if (step.kind !== "join" || !step.remote.existingId) return;
    const session = await createPairingSession({ vaultId: step.remote.existingId, ttlMs: 5 * 60_000 });
    sessionRef.current = session;
    setPassphrase("");
    setReceiving({ session, qr: pairingRequestQr(session) });
  });
  const receiveResponse = () => run(async () => {
    if (!receiving || step.kind !== "join") return;
    const { key } = await scanPairingResponse(receiving.session, step.remote.existingId);
    clearPairing();
    await step.remote.joinWithKey(key);
    markUnlocked();
  });
  const scanRequest = () => run(async () => {
    const request = await scanPairingRequest();
    if (request.vaultId !== vaultId(getUnlockedVaultKey())) throw new Error(strings.pairingDifferentVault());
    setApproval(request);
  });
  const approve = () => run(async () => {
    if (!approval) return;
    const key = getUnlockedVaultKey();
    const qr = await approvePairingRequest(approval, { key, vaultId: vaultId(key) });
    setApproval(undefined);
    setResponse(qr);
  });
  const editable = !busy && !loading;
  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ width: "100%", maxWidth: 580, alignSelf: "center", padding: 20, gap: 12 }}>
      <Heading>{strings.windnotesRemoteSync()}</Heading>
      {error ? <Paragraph accessibilityLiveRegion="polite">{error}</Paragraph> : null}
      {receiving ? (
        <>
          <Heading>{strings.pairUnlockedDevice()}</Heading>
          <Paragraph>{strings.pairRequestInstructions()}</Paragraph>
          <View style={{ alignSelf: "center" }}><QRCode value={receiving.qr} size={216} quietZone={12} /></View>
          <Heading>{verificationCode(receiving.session)}</Heading>
          <Button title={strings.scanApprovedResponse()} type="accent" onPress={receiveResponse} disabled={busy} />
          <Button title={strings.cancelPairing()} type="plain" onPress={clearPairing} disabled={busy} />
        </>
      ) : approval ? (
        <>
          <Heading>{strings.approveNewDevice()}</Heading>
          <Paragraph>{strings.comparePairingCode()}</Paragraph>
          <Heading>{verificationCode(approval)}</Heading>
          <Button title={strings.pairingCodesMatch()} type="accent" onPress={approve} disabled={busy} />
          <Button title={strings.cancelPairing()} type="plain" onPress={clearPairing} disabled={busy} />
        </>
      ) : response ? (
        <>
          <Heading>{strings.scanResponseOnNewDevice()}</Heading>
          <Paragraph>{strings.encryptedPairingResponse()}</Paragraph>
          <View style={{ alignSelf: "center" }}><QRCode value={response} size={216} quietZone={12} /></View>
          <Button title={strings.done()} onPress={clearPairing} />
        </>
      ) : unlocked ? (
        <>
          <Paragraph>{strings.vaultUnlockedOffline()}</Paragraph>
          {isPairingAvailable && <Button title={strings.pairNewDevice()} onPress={scanRequest} disabled={busy} />}
          <Button title={strings.syncNow()} onPress={sync} disabled={busy} />
          <Button title={strings.lockRemoteVault()} onPress={() => run(async () => {
            await lockRemote();
            setUnlocked(false);
          })} disabled={busy} />
          {onContinue && <Button title={strings.openNotes()} type="accent" onPress={onContinue} disabled={busy} />}
        </>
      ) : step.kind === "connect" ? (
        <>
          <Paragraph>{strings.connectStorageProvider()}</Paragraph>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {protocols.filter(isStorageProtocolAvailable).map((value) => (
              <Button key={value} title={value === "webdav" ? "WebDAV" : value.toUpperCase()} type={protocol === value ? "accent" : "secondary"} onPress={() => {
                if (protocol !== value) {
                  setProtocol(value);
                  setUrl("");
                  setPassword("");
                  setFingerprint("");
                  setAllowPlainFtp(false);
                }
              }} disabled={!editable} />
            ))}
          </View>
          <Field value={url} onChangeText={setUrl} placeholder={protocol === "webdav" ? strings.webdavDirectoryUrlPlaceholder() : strings.storageHostOrDirectoryUrlPlaceholder(protocol.toUpperCase())} editable={editable} />
          <Field value={path} onChangeText={setPath} placeholder={strings.remoteVaultDirectory()} editable={editable} />
          <Field value={username} onChangeText={setUsername} placeholder={strings.storageUsername()} editable={editable} />
          <Field value={password} onChangeText={setPassword} placeholder={strings.storagePassword()} secureTextEntry editable={editable} />
          {protocol === "ftps" && <Paragraph>{strings.ftpTlsNote()}</Paragraph>}
          {protocol === "sftp" && <>
            <Paragraph>{strings.sftpFingerprintNote()}</Paragraph>
            <Field value={hostKeyFingerprint} onChangeText={setFingerprint} placeholder={strings.sshHostFingerprint()} editable={editable} />
          </>}
          {protocol === "ftp" && <>
            <Paragraph>{strings.ftpWarning()}</Paragraph>
            {!allowPlainFtp && <Button title={strings.allowPlainFtp()} onPress={() => setAllowPlainFtp(true)} disabled={!editable} />}
          </>}
          <Button title={busy ? strings.remoteVaultChecking() : strings.remoteVaultCheckStorage()} type="accent" onPress={connect} disabled={!editable || !url.trim() || !username || !password || (protocol === "ftp" && !allowPlainFtp) || (protocol === "sftp" && !hostKeyFingerprint.trim())} />
        </>
      ) : (
        <>
          {step.kind === "create" ? <Paragraph>{strings.remoteVaultNoneFound()}</Paragraph> : null}
          {step.kind === "join" ? <Paragraph>{strings.remoteVaultDetected()}</Paragraph> : null}
          <Heading>{step.kind === "create" ? strings.createRemoteVault() : step.kind === "confirm" ? strings.verifyUploadedKey() : strings.joinRemoteVault()}</Heading>
          <Paragraph>{step.kind === "create" ? strings.noKeyVaultPassphrase() : step.kind === "confirm" ? strings.verifyKeyPassphrase() : strings.joinVaultPassphrase()}</Paragraph>
          <Field key={step.kind} value={passphrase} onChangeText={setPassphrase} placeholder={step.kind === "confirm" ? strings.reenterVaultPassphrase() : strings.vaultPassphrase()} secureTextEntry editable={editable} />
          <Button type="accent" title={step.kind === "create" ? strings.createUploadEncryptedKey() : step.kind === "confirm" ? strings.downloadVerifyKey() : strings.unlockExistingVault()} onPress={submitPassphrase} disabled={!editable || passphrase.length < (step.kind === "create" ? 12 : 1)} />
          {step.kind === "join" && isPairingAvailable && <Button title={strings.pairFromUnlockedDevice()} type="secondary" onPress={requestPairing} disabled={!editable} />}
          <Button type="plain" title={strings.changeStorageConnection()} onPress={clearSetup} disabled={busy} />
        </>
      )}
      {!unlocked && onContinue && <Button title={strings.continueOffline()} type="secondary" onPress={onContinue} disabled={busy} />}
      {!unlocked && onBack && <Button title={strings.backToWelcome()} type="plain" onPress={onBack} disabled={busy} />}
    </ScrollView>
  );
}
