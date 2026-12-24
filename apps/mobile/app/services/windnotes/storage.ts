// SPDX-License-Identifier: GPL-3.0-or-later
import { NativeModules } from "react-native";
import type { RemoteEntry, RemoteStorage, StorageProtocol } from "./remote";

export type StorageCredentials = { url: string; username: string; password: string; hostKeyFingerprint?: string };
type NativeProtocol = Exclude<StorageProtocol, "webdav">;
const native = NativeModules.WindnotesStorage as undefined | {
  operate(protocol: NativeProtocol, url: string, username: string, password: string, fingerprint: string, operation: string, path: string, value: string): Promise<string | null>;
};
export const hasNativeStorage = !!native;

export class NativeFileStorage implements RemoteStorage {
  constructor(private readonly protocol: NativeProtocol, private readonly settings: StorageCredentials) {}

  private call(operation: string, path: string, value = "") {
    if (!native) throw new Error(`${this.protocol.toUpperCase()} storage is unavailable on this platform.`);
    const { url, username, password, hostKeyFingerprint } = this.settings;
    return native.operate(this.protocol, url, username, password, hostKeyFingerprint ?? "", operation, path, value);
  }
  async list(path: string): Promise<RemoteEntry[]> {
    const names: string[] = JSON.parse((await this.call("list", path)) ?? "[]");
    return names.map((name) => ({ path: path ? `${path}/${name}` : name }));
  }
  async read(path: string) { return (await this.call("read", path)) ?? undefined; }
  async write(path: string, value: string, ifAbsent = false) {
    return (await this.call(ifAbsent ? "write-new" : "write", path, value)) === "true";
  }
  async delete(path: string) { await this.call("delete", path); }
  async getEtag(_path: string) { return undefined; }
  async ensureDirectory(path: string) {
    let current = "";
    for (const part of path.split("/").filter(Boolean)) {
      current = current ? `${current}/${part}` : part;
      await this.call("mkdir", current);
    }
  }
}
