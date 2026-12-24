// SPDX-License-Identifier: GPL-3.0-or-later
import React, { useEffect, useRef, useState } from "react";
import { ScrollView, TextInput, View } from "react-native";
import { useThemeColors } from "@notesnook/theme";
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
  const [intent, setIntent] = useState<"create" | "join">("create");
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
      setIntent("join");
      setProtocol(settings.protocol);
      setUrl(settings.url);
      setPath(settings.path);
      setUsername(settings.username);
      setFingerprint(settings.hostKeyFingerprint ?? "");
      setUnlocked(isRemoteUnlocked());
    }).catch(() => {
      if (!cancelled) setError("Could not load remote storage settings.");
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
    catch (error) { setError(error instanceof Error ? error.message : "Remote storage operation failed."); }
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
    ToastManager.show({ heading: "Remote vault verified and unlocked", type: "success" });
  };
  const sync = () => run(async () => {
    const result = await syncRemote();
    if (result.downloaded) Navigation.queueRoutesForUpdate("Notes");
    ToastManager.show({ heading: `Uploaded ${result.uploaded}, downloaded ${result.downloaded}, branches ${result.branches.length}`, type: result.branches.length ? "info" : "success" });
  });
  const connect = () => run(async () => {
    const remote = await probeRemote({ protocol, url, path, username, password, hostKeyFingerprint }, intent);
    setStep(intent === "join" ? { kind: "join", remote } : { kind: "create", remote });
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
    if (request.vaultId !== vaultId(getUnlockedVaultKey())) throw new Error("This code is for a different vault.");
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
      <Heading>Encrypted remote sync</Heading>
      {error ? <Paragraph accessibilityLiveRegion="polite">{error}</Paragraph> : null}
      {receiving ? (
        <>
          <Heading>Pair with an unlocked device</Heading>
          <Paragraph>On the other device, open Encrypted remote sync and choose Pair a new device. Scan this request and compare the code on both screens.</Paragraph>
          <View style={{ alignSelf: "center" }}><QRCode value={receiving.qr} size={216} quietZone={12} /></View>
          <Heading>{verificationCode(receiving.session)}</Heading>
          <Button title="Scan the approved response" type="accent" onPress={receiveResponse} disabled={busy} />
          <Button title="Cancel pairing" type="plain" onPress={clearPairing} disabled={busy} />
        </>
      ) : approval ? (
        <>
          <Heading>Approve a new device?</Heading>
          <Paragraph>Compare this code with the one displayed on the new device. Approve only if you control that device and the codes match.</Paragraph>
          <Heading>{verificationCode(approval)}</Heading>
          <Button title="Codes match — approve" type="accent" onPress={approve} disabled={busy} />
          <Button title="Cancel pairing" type="plain" onPress={clearPairing} disabled={busy} />
        </>
      ) : response ? (
        <>
          <Heading>Scan this response on the new device</Heading>
          <Paragraph>This code is encrypted for the device you approved. The new device still needs its own storage credentials.</Paragraph>
          <View style={{ alignSelf: "center" }}><QRCode value={response} size={216} quietZone={12} /></View>
          <Button title="Done" onPress={clearPairing} />
        </>
      ) : unlocked ? (
        <>
          <Paragraph>Your vault is unlocked on this device. Your notes stay available offline.</Paragraph>
          {isPairingAvailable && <Button title="Pair a new device" onPress={scanRequest} disabled={busy} />}
          <Button title="Sync now" onPress={sync} disabled={busy} />
          <Button title="Lock remote vault on this device" onPress={() => run(async () => {
            await lockRemote();
            setUnlocked(false);
          })} disabled={busy} />
          {onContinue && <Button title="Open notes" type="accent" onPress={onContinue} disabled={busy} />}
        </>
      ) : step.kind === "connect" ? (
        <>
          <Paragraph>Connect to your storage provider. The storage password and the vault passphrase are separate.</Paragraph>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            <Button title="Create new vault" type={intent === "create" ? "accent" : "secondary"} onPress={() => setIntent("create")} disabled={!editable} />
            <Button title="Join existing vault" type={intent === "join" ? "accent" : "secondary"} onPress={() => setIntent("join")} disabled={!editable} />
          </View>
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
          <Field value={url} onChangeText={setUrl} placeholder={protocol === "webdav" ? "HTTPS WebDAV directory URL" : `${protocol.toUpperCase()} host or directory URL`} editable={editable} />
          <Field value={path} onChangeText={setPath} placeholder="Remote vault directory" editable={editable} />
          <Field value={username} onChangeText={setUsername} placeholder="Storage username" editable={editable} />
          <Field value={password} onChangeText={setPassword} placeholder="Storage password" secureTextEntry editable={editable} />
          {protocol === "ftps" && <Paragraph>FTPS uses explicit TLS by default. Specify port 990 for implicit TLS.</Paragraph>}
          {protocol === "sftp" && <>
            <Paragraph>Check the SHA256 host fingerprint with your storage administrator before connecting.</Paragraph>
            <Field value={hostKeyFingerprint} onChangeText={setFingerprint} placeholder="SSH host fingerprint (SHA256:…)" editable={editable} />
          </>}
          {protocol === "ftp" && <>
            <Paragraph>FTP sends your storage username and password without transport encryption. Use SFTP, FTPS, or HTTPS WebDAV if available. Vault files are still encrypted on this device.</Paragraph>
            {!allowPlainFtp && <Button title="Allow plain FTP for this connection" onPress={() => setAllowPlainFtp(true)} disabled={!editable} />}
          </>}
          <Button title={busy ? "Checking…" : intent === "create" ? "Check storage for a new vault" : "Find existing vault"} type="accent" onPress={connect} disabled={!editable || !url.trim() || !username || !password || (protocol === "ftp" && !allowPlainFtp) || (protocol === "sftp" && !hostKeyFingerprint.trim())} />
        </>
      ) : (
        <>
          <Heading>{step.kind === "create" ? "Create a remote vault" : step.kind === "confirm" ? "Verify the uploaded key" : "Join the existing vault"}</Heading>
          <Paragraph>{step.kind === "create" ? "No key file was found. Choose a separate vault passphrase with at least 12 characters. It will not be uploaded." : step.kind === "confirm" ? "The encrypted key file was uploaded. Enter your vault passphrase again to download and unlock the stored key. If you leave now, you can join this vault later." : "Enter the separate vault passphrase you used to create this vault."}</Paragraph>
          <Field key={step.kind} value={passphrase} onChangeText={setPassphrase} placeholder={step.kind === "confirm" ? "Re-enter vault passphrase" : "Vault passphrase"} secureTextEntry editable={editable} />
          <Button type="accent" title={step.kind === "create" ? "Create and upload encrypted key" : step.kind === "confirm" ? "Download and verify key" : "Unlock existing vault"} onPress={submitPassphrase} disabled={!editable || passphrase.length < (step.kind === "create" ? 12 : 1)} />
          {step.kind === "join" && isPairingAvailable && <Button title="Pair from an unlocked device" type="secondary" onPress={requestPairing} disabled={!editable} />}
          <Button type="plain" title="Change storage connection" onPress={clearSetup} disabled={busy} />
        </>
      )}
      {!unlocked && onContinue && <Button title="Continue offline" type="secondary" onPress={onContinue} disabled={busy} />}
      {!unlocked && onBack && <Button title="Back to welcome" type="plain" onPress={onBack} disabled={busy} />}
    </ScrollView>
  );
}
