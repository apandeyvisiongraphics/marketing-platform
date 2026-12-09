import { useRef, useState, type ChangeEvent, type KeyboardEvent, type MouseEvent } from "react";
import type { Attachment, LinkCreate } from "@platform/shared";
import { downloadFile } from "./api";

// The largest file the app takes (legacy upload, line 1890).
const largestFileBytes = 20 * 1024 * 1024;

// Names a file's kind from its content type or name, like the legacy list (legacy ftype, line 5311).
function describeFileType(file: Attachment): string {
  const name = (file.name ?? "").toLowerCase();
  const type = file.type ?? "";
  if (/pdf/.test(type) || /\.pdf$/.test(name)) return "PDF";
  if (/^image\//.test(type) || /\.(png|jpe?g|gif|webp|svg)$/.test(name)) return "Image";
  if (/^video\//.test(type) || /\.(mp4|mov|webm)$/.test(name)) return "Video";
  if (/sheet|excel|csv/.test(type) || /\.(xlsx?|csv)$/.test(name)) return "Sheet";
  if (/word|document/.test(type) || /\.docx?$/.test(name)) return "Doc";
  if (/presentation|powerpoint/.test(type) || /\.pptx?$/.test(name)) return "Slides";
  return "File";
}

// Shows a file size in MB from 1 MB up, otherwise in KB (at least 1), like legacy fsize (line 5312).
function describeFileSize(bytes: number | null): string {
  if (!bytes) return "";
  return bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

// Gives a link's host name without "www.", or "" when it cannot be read (legacy host, line 5313).
function findHostName(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

// Puts https:// in front of a link that does not start with http:// or https://, as legacy linkadd does (line 1885).
function addWebPrefix(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`;
}

// The drawer's "Files & links" section (F25, legacy filesSec as redone at line 5313): the count, one row per file
// (name, kind, size) and then per link (label or address, "Link", host), each with remove; a row to add a link with
// an optional label; and "Upload file (up to 20 MB)". Links open in a new tab. A file is fetched with the login and
// saved under its name. The server decides who may change what; its refusals show as toasts. It shows the attachments of
// an item or a pipeline request; the drawer passes the calls that add and remove them.
export function FilesSection({
  attachments,
  userId,
  canEdit,
  onAddLink,
  onUpload,
  onRemove,
  showToast,
}: {
  attachments: Attachment[];
  userId: number;
  canEdit: boolean;
  onAddLink: (link: LinkCreate) => Promise<boolean>;
  onUpload: (file: File) => Promise<boolean>;
  onRemove: (attachmentId: number) => void;
  showToast: (message: string) => void;
}) {
  const [linkUrl, setLinkUrl] = useState("");
  const [linkLabel, setLinkLabel] = useState("");
  const [uploadingName, setUploadingName] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const files = attachments.filter((attachment) => attachment.kind === "file");
  const links = attachments.filter((attachment) => attachment.kind === "link");

  // Adds the typed link with its label and empties both boxes once it is saved. An empty address does nothing.
  async function addTypedLink() {
    const url = linkUrl.trim();
    if (!url) return;
    if (await onAddLink({ url: addWebPrefix(url), label: linkLabel.trim() })) {
      setLinkUrl("");
      setLinkLabel("");
    }
  }

  // Adds the typed link when Enter is pressed in the address box (legacy line 1855).
  function addOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addTypedLink();
  }

  // Uploads the chosen file, refusing one over 20 MB with the legacy message before anything is sent.
  // The picker is emptied so the same file can be chosen again.
  async function uploadChosenFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (file.size > largestFileBytes) {
      showToast("That file is over 20 MB. Upload it to Drive or OneDrive and add the link.");
      return;
    }
    setUploadingName(file.name);
    await onUpload(file);
    setUploadingName("");
  }

  // Downloads a file with the login and saves it under its name; a refusal shows as a toast.
  // The temporary link is released a moment later, because releasing it at once cancels the save in some browsers.
  async function openFile(event: MouseEvent<HTMLAnchorElement>, file: Attachment) {
    event.preventDefault();
    try {
      const { content } = await downloadFile(userId, file.url);
      const objectUrl = URL.createObjectURL(content);
      const saveLink = document.createElement("a");
      saveLink.href = objectUrl;
      saveLink.download = file.name ?? "file";
      saveLink.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Draws the remove button of a row, only for people who may edit the record.
  function renderRemove(attachment: Attachment, label: string) {
    if (!canEdit) return <span />;
    return (
      <button type="button" aria-label={label} onClick={() => onRemove(attachment.id)}>
        ×
      </button>
    );
  }

  return (
    <section className="drawer-section" aria-label="Files & links">
      <h3>
        Files &amp; links <span className="muted section-count">{files.length + links.length}</span>
      </h3>
      {files.length + links.length > 0 ? (
        <ul className="file-list" aria-label="Files and links">
          {files.map((file) => (
            <li key={file.id} className="file-row">
              <span aria-hidden="true">📄</span>
              <a href={file.url} onClick={(event) => openFile(event, file)}>
                {file.name}
              </a>
              <span className="file-detail">{describeFileType(file)}</span>
              <span className="file-detail">{describeFileSize(file.size)}</span>
              {renderRemove(file, `Remove ${file.name}`)}
            </li>
          ))}
          {links.map((link) => (
            <li key={link.id} className="file-row">
              <span aria-hidden="true">🔗</span>
              <a href={link.url} target="_blank" rel="noopener noreferrer">
                {link.label || link.url}
              </a>
              <span className="file-detail">Link</span>
              <span className="file-detail">{findHostName(link.url)}</span>
              {renderRemove(link, "Remove link")}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted section-note">No files or links yet.</p>
      )}
      {canEdit && (
        <div className="add-row">
          <input
            type="url"
            aria-label="Link URL"
            placeholder="Paste a link (Drive, OneDrive, YouTube, Canva…)"
            value={linkUrl}
            onChange={(event) => setLinkUrl(event.target.value)}
            onKeyDown={addOnEnter}
          />
          <input
            type="text"
            className="link-label"
            aria-label="Link label"
            placeholder="Label (optional)"
            value={linkLabel}
            onChange={(event) => setLinkLabel(event.target.value)}
          />
          <button type="button" className="btn sm" onClick={addTypedLink}>
            Add link
          </button>
          <button type="button" className="btn sm" disabled={uploadingName !== ""} onClick={() => fileInputRef.current?.click()}>
            Upload file (up to 20 MB)
          </button>
          <input ref={fileInputRef} type="file" aria-label="File to upload" hidden onChange={uploadChosenFile} />
        </div>
      )}
      {uploadingName && (
        <p className="muted section-note" role="status">
          Uploading {uploadingName}…
        </p>
      )}
    </section>
  );
}
