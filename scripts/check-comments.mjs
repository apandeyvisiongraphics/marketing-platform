// Fails when a function has no comment on the line directly above it.
// This enforces the project rule in CLAUDE.md. Run it with: node scripts/check-comments.mjs
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// Folders that hold our own source code.
const sourceFolders = ["apps", "packages", "tests"];

// Folders that are never checked (libraries and build output).
const skippedFolders = new Set(["node_modules", "dist", ".vite", "playwright-report", "test-results"]);

// Line patterns that mark the start of a function.
const functionStarts = [
  /^\s*(export\s+)?(default\s+)?(async\s+)?function\s*\*?\s*\w+/,
  /^\s*(export\s+)?const\s+\w+\s*(:[^=]+)?=\s*(async\s*)?(\([^)]*\)|\w+)\s*(:[^=]+)?=>/,
  /^\s*(export\s+)?const\s+\w+\s*=\s*(async\s+)?function\b/,
];

// Lists every .ts and .tsx source file under a folder, skipping libraries, build output and .d.ts files.
function listSourceFiles(folder) {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    if (skippedFolders.has(name)) return [];
    if (statSync(path).isDirectory()) return listSourceFiles(path);
    return /\.tsx?$/.test(name) && !name.endsWith(".d.ts") ? [path] : [];
  });
}

// Says whether a line is part of a comment (// text, /* text, * text or */).
function isCommentLine(line) {
  return /^\s*(\/\/|\/\*|\*)/.test(line);
}

// Returns a message for each function in one file that has no comment directly above it.
function findUncommentedFunctions(file) {
  const lines = readFileSync(file, "utf8").split("\n");
  const problems = [];
  lines.forEach((line, index) => {
    if (!functionStarts.some((pattern) => pattern.test(line))) return;
    if (!isCommentLine(lines[index - 1] ?? "")) {
      problems.push(`${file}:${index + 1}  ${line.trim()}`);
    }
  });
  return problems;
}

const files = sourceFolders.filter(existsSync).flatMap(listSourceFiles);
const problems = files.flatMap(findUncommentedFunctions);

if (problems.length > 0) {
  console.log("These functions have no comment above them:\n");
  console.log(problems.join("\n"));
  process.exit(1);
}
console.log(`All functions in ${files.length} files have a comment above them.`);
