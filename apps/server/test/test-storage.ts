import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLocalFileStorage } from "../src/file-storage";

// A file storage in a new empty folder under the system's temporary folder, so tests never touch real uploads.
export function createTestStorage() {
  const folder = mkdtempSync(join(tmpdir(), "marketing-files-"));
  return { folder, storage: createLocalFileStorage(folder) };
}
