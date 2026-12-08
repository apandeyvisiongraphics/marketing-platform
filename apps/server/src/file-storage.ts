import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Readable } from "node:stream";

// Where uploaded files are kept, by a key the server chooses (spec Q14). Development keeps them in a local
// folder; cloud storage can replace it later without changing the routes.
export type FileStorage = {
  save: (key: string, content: Buffer) => Promise<void>;
  open: (key: string) => Readable;
};

// Keeps files in a folder on this computer, one file per key. Keys are checked so a key can never
// point outside the folder.
export function createLocalFileStorage(folder: string): FileStorage {
  // Turns a key into its path inside the folder, refusing keys with slashes or a leading dot.
  const pathOf = (key: string) => {
    if (!/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(key)) throw new Error(`Not a valid storage key: ${key}`);
    return join(folder, key);
  };
  return {
    // Writes the file, making the folder the first time.
    save: async (key, content) => {
      await mkdir(folder, { recursive: true });
      await writeFile(pathOf(key), content, { flag: "wx" });
    },
    // Reads the file back as a stream.
    open: (key) => createReadStream(pathOf(key)),
  };
}
