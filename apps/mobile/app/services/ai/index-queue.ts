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

import { EVENTS, type DatabaseUpdatedEvent } from "@notesnook/core";
import { db } from "../../common/database";
import { useUserStore } from "../../stores/use-user-store";
import { getAISettings } from "./config";
import { indexNote, removeFromIndex } from "./index-store";
import { getEmbeddingSource, getExcludedNoteIds } from "./service";

const DEBOUNCE_MS = 4000;

type Subscription = { unsubscribe: () => void };

let subscription: Subscription | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let flushing = false;
const pending = new Set<string>();

/** Note ids affected by a database event (content rows carry their note id). */
function noteIdsOf(event: DatabaseUpdatedEvent): string[] {
  if (event.collection === "notes") {
    return event.type === "upsert" ? [event.item.id] : event.ids;
  }
  if (event.collection === "content") {
    return event.type === "upsert"
      ? [event.item.noteId].filter((id): id is string => !!id)
      : event.ids;
  }
  return [];
}

/**
 * Indexes pending notes one at a time. Nothing runs while the app is locked
 * or until the user has enabled vault access with an embedding model; failed
 * items stay queued and are retried on the next change.
 */
async function flush() {
  if (flushing || !pending.size) return;
  if (useUserStore.getState().appLocked) return;
  const settings = await getAISettings();
  const embedding = settings.access === "vault" ? await getEmbeddingSource() : undefined;
  if (!embedding) return;

  flushing = true;
  try {
    const excluded = await getExcludedNoteIds();
    for (const id of [...pending]) {
      const note = await db.notes.note(id);
      if (!note || note.dateDeleted) {
        await removeFromIndex(id);
        pending.delete(id);
        continue;
      }
      try {
        await indexNote(note, embedding, (noteId) => excluded.has(noteId));
        pending.delete(id);
      } catch {
        // Provider or network failure: keep the note queued for later.
        break;
      }
    }
  } finally {
    flushing = false;
  }
}

/**
 * Keeps the search index in sync with note changes. It only does work when
 * the user has configured an embedding model and allowed vault access.
 */
export function startAIIndexQueue() {
  if (subscription) return;
  subscription = db.eventManager.subscribe(
    EVENTS.databaseUpdated,
    (event: DatabaseUpdatedEvent) => {
      const ids = noteIdsOf(event);
      if (!ids.length) return;
      for (const id of ids) if (id) pending.add(id);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void flush(), DEBOUNCE_MS);
    }
  );
}

export function stopAIIndexQueue() {
  subscription?.unsubscribe();
  subscription = undefined;
  if (timer) clearTimeout(timer);
  timer = undefined;
  pending.clear();
}
