import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll } from "vitest";
import { createLocalFileStorage } from "../src/file-storage";

// A file storage in a new empty folder under the system's temporary folder, so tests never touch real uploads.
// The folder is removed when the test file finishes.
export function createTestStorage() {
  const folder = mkdtempSync(join(tmpdir(), "marketing-files-"));
  afterAll(() => rm(folder, { recursive: true, force: true }));
  return createLocalFileStorage(folder);
}
