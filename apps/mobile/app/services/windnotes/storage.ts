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
