// The FileStore on the browser's origin-private file system (OPFS): staged
// audio and the kept originals live here (plan, decision 6). OPFS is
// origin-scoped, persists without a user gesture, and works in all current
// browsers; the sync access handle gives the random-access writes that
// append_audio needs, at a byte offset, exactly like the server's protocol.
//
// Node has no OPFS, so the tests use the in-memory store (adapters/memory.ts);
// this one runs in the browser, in the engine worker or the page thread.

import { OutOfSequence } from "../application/ports.ts";
import type { FileStore } from "../application/ports.ts";
import { Job } from "../domain/job.ts";

// OPFS handles, typed loosely: the DOM lib does not carry them all everywhere.
interface AnyHandle {
  getDirectoryHandle?(name: string, options?: { create?: boolean }): Promise<AnyHandle>;
  getFileHandle?(name: string, options?: { create?: boolean }): Promise<AnyFileHandle>;
  removeEntry?(name: string, options?: { recursive?: boolean }): Promise<void>;
}
interface AnyFileHandle {
  createSyncAccessHandle(): Promise<AnySyncAccessHandle>;
  getFile(): Promise<AnyFile>;
}
interface AnySyncAccessHandle {
  write(buffer: ArrayBufferView, options?: { at?: number }): number;
  read(buffer: ArrayBufferView, options?: { at?: number }): number;
  truncate(newSize: number): void;
  close(): void;
  flush(): void;
}
interface AnyFile {
  size?: number;
}

const root = async (): Promise<AnyHandle> => {
  const storage = (globalThis as Record<string, unknown>).navigator as {
    storage?: { getDirectory?: () => Promise<AnyHandle> };
  } | undefined;
  if (!storage?.storage?.getDirectory) throw new Error("this browser has no origin-private file system");
  return storage.storage.getDirectory();
};

// The stored paths are "folder/name" (the server's convention); OPFS directories
// mirror them.
const segments = (stored_path: string): string[] => stored_path.split("/").filter(Boolean);

const directory_for = async (path: string[], create: boolean): Promise<AnyHandle> => {
  let dir: AnyHandle = await root();
  for (const segment of path.slice(0, -1)) {
    dir = (await dir.getDirectoryHandle!(segment, { create })) as AnyHandle;
  }
  return dir;
};

export class OpfsFileStore implements FileStore {
  async stage_upload(job_id: string, filename: string, content: Uint8Array): Promise<{ stored_path: string; size: number }> {
    const path = [".work", job_id, filename];
    const dir = await directory_for(path, true);
    const file = await dir.getFileHandle!(path[path.length - 1], { create: true });
    const handle = await file.createSyncAccessHandle();
    try {
      handle.truncate(0);
      handle.write(content);
      handle.flush();
    } finally {
      handle.close();
    }
    return { stored_path: path.join("/"), size: content.length };
  }

  async append_audio(stored_path: string, offset: number, content: Uint8Array): Promise<number> {
    const path = segments(stored_path);
    const dir = await directory_for(path, true);
    const file = await dir.getFileHandle!(path[path.length - 1], { create: true });
    const handle = await file.createSyncAccessHandle();
    try {
      // The size the job knows of is the file's size; a piece that would leave
      // a gap is refused, exactly as on the server.
      const size = (await file.getFile()).size ?? 0;
      if (offset > size) throw new OutOfSequence(size);
      // Writing at the stated offset, rather than at the end, is what makes a
      // piece that is sent twice harmless.
      handle.write(content, { at: offset });
      handle.flush();
      return Math.max(size, offset + content.length);
    } finally {
      handle.close();
    }
  }

  async exists(stored_path: string): Promise<boolean> {
    try {
      const path = segments(stored_path);
      const dir = await directory_for(path, false);
      await dir.getFileHandle!(path[path.length - 1]);
      return true;
    } catch {
      return false;
    }
  }

  async read(stored_path: string): Promise<Uint8Array> {
    const path = segments(stored_path);
    const dir = await directory_for(path, false);
    const file = await dir.getFileHandle!(path[path.length - 1]);
    const handle = await file.createSyncAccessHandle();
    try {
      const size = (await file.getFile()).size ?? 0;
      const buffer = new Uint8Array(size);
      handle.read(buffer, { at: 0 });
      return buffer;
    } finally {
      handle.close();
    }
  }

  async discard(job: Job): Promise<void> {
    await this.#remove_tree(".work", job.id);
  }

  async erase(job: Job): Promise<void> {
    for (const stored of [job.stored_path, ...job.outputs]) {
      if (stored) await this.#remove_file(stored);
    }
    await this.discard(job);
  }

  async #remove_tree(...parts: string[]): Promise<void> {
    try {
      // The parent directory removes the entry; OPFS has no rmdir on a handle.
      const parent = await directory_for(parts.slice(0, -1), false);
      await parent.removeEntry?.(parts[parts.length - 1], { recursive: true });
    } catch {
      // missing is fine
    }
  }

  async #remove_file(stored_path: string): Promise<void> {
    try {
      const path = segments(stored_path);
      const dir = await directory_for(path, false);
      await dir.removeEntry?.(path[path.length - 1]);
    } catch {
      // missing is fine
    }
  }
}
