import { Fragment, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { Member } from "@platform/shared";

// The colours of the legacy formatting bar (vg-kit, legacy line 35). The CSS gives each its light and dark shade.
const textColours = ["black", "green", "red", "amber", "blue", "grey"] as const;

// One stored mark (legacy rich() and VGK.richMarks, lines 1296 and 177): **bold**, {colour}…{/colour},
// a web link, or a mention written @{memberId}.
const markPattern = /\*\*([\s\S]+?)\*\*|\{(black|green|red|amber|blue|grey)\}([\s\S]*?)\{\/\2\}|(https?:\/\/[^\s<]+)|@\{(\d+)\}/;

// The @name being typed just before the cursor, as the legacy picker reads it (legacy line 1436).
const typedMentionPattern = /(^|\s)@([A-Za-z-]*)$/;

// The open @ picker: the members it offers, the highlighted one, and where the typed "@" starts.
type MentionPicker = { members: Member[]; highlighted: number; start: number };

// Turns stored mentions @{memberId} into @Name for typing (legacy toDisplay).
function showMentionsAsNames(text: string, members: Member[]): string {
  return text.replace(/@\{(\d+)\}/g, (_mention, memberId) => `@${findMemberName(members, Number(memberId))}`);
}

// Turns typed @Name back into @{memberId} for saving (legacy toTokens). A name that matches nobody stays as typed.
function storeMentionsAsIds(text: string, members: Member[]): string {
  return text.replace(/@([A-Za-z][A-Za-z-]*)/g, (mention, name: string) => {
    const member = members.find((each) => each.name.toLowerCase() === name.toLowerCase());
    return member ? `@{${member.id}}` : mention;
  });
}

// Finds a member's first name, or "someone" like the legacy page when the id is unknown.
function findMemberName(members: Member[], memberId: number): string {
  return members.find((member) => member.id === memberId)?.name ?? "someone";
}

// Shows text with its line breaks.
function renderLineBreaks(text: string): ReactNode {
  return text.split("\n").map((line, index) => (
    <Fragment key={index}>
      {index > 0 && <br />}
      {line}
    </Fragment>
  ));
}

// Shows stored text with its marks: bold, colours, clickable links and highlighted mentions (your own in green).
function renderRichText(text: string, members: Member[], myMemberId: number): ReactNode {
  const match = markPattern.exec(text);
  if (!match) return renderLineBreaks(text);
  const [whole, boldText, colour, colouredText, link, mentionedId] = match;
  let mark: ReactNode;
  if (boldText !== undefined) mark = <b>{renderRichText(boldText, members, myMemberId)}</b>;
  else if (colour !== undefined) mark = <span className={`text-${colour}`}>{renderRichText(colouredText, members, myMemberId)}</span>;
  else if (link !== undefined) {
    mark = (
      <a href={link} target="_blank" rel="noopener">
        {link.length > 48 ? `${link.slice(0, 45)}…` : link}
      </a>
    );
  } else {
    mark = (
      <span className={Number(mentionedId) === myMemberId ? "mention me" : "mention"}>
        @{findMemberName(members, Number(mentionedId))}
      </span>
    );
  }
  return (
    <>
      {renderLineBreaks(text.slice(0, match.index))}
      {mark}
      {renderRichText(text.slice(match.index + whole.length), members, myMemberId)}
    </>
  );
}

// Puts marks around the selected text and keeps the same text selected.
function wrapSelection(field: HTMLTextAreaElement, opening: string, closing: string) {
  const { selectionStart: start, selectionEnd: end, value } = field;
  field.value = value.slice(0, start) + opening + value.slice(start, end) + closing + value.slice(end);
  field.setSelectionRange(start + opening.length, end + opening.length);
}

// Starts each selected line with "• " or with "1. ", "2. "…, the way the legacy list buttons store lists.
function markLines(field: HTMLTextAreaElement, numbered: boolean) {
  const { selectionStart, selectionEnd, value } = field;
  const firstLineStart = value.lastIndexOf("\n", selectionStart - 1) + 1;
  const lines = value.slice(firstLineStart, selectionEnd).split("\n");
  const marked = lines.map((line, index) => `${numbered ? `${index + 1}.` : "•"} ${line}`).join("\n");
  field.value = value.slice(0, firstLineStart) + marked + value.slice(selectionEnd);
}

// A long-text field with the legacy formatting bar and @ picker (F52). It shows names while you type,
// saves plain text with the legacy marks when you leave it, and shows the formatted text with clickable links below.
// View-only fields show the formatted text alone.
export function RichTextField({
  label,
  value,
  placeholder,
  members,
  myMemberId,
  readOnly,
  onSave,
}: {
  label: string;
  value: string;
  placeholder: string;
  members: Member[];
  myMemberId: number;
  readOnly: boolean;
  onSave: (text: string) => void;
}) {
  const fieldId = useId();
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [picker, setPicker] = useState<MentionPicker | null>(null);
  const activeMembers = members.filter((member) => member.active);

  // Saves the text when it differs from the saved text.
  function saveIfChanged() {
    const text = storeMentionsAsIds(fieldRef.current!.value, members);
    if (text !== value) onSave(text);
  }

  // Applies one formatting button to the selection, then saves.
  function format(change: (field: HTMLTextAreaElement) => void) {
    change(fieldRef.current!);
    saveIfChanged();
  }

  // Opens the @ picker while a name is being typed after "@", offering the members whose first name starts with it.
  function updatePicker() {
    const field = fieldRef.current!;
    const typed = typedMentionPattern.exec(field.value.slice(0, field.selectionStart));
    const offered = typed ? activeMembers.filter((member) => member.name.toLowerCase().startsWith(typed[2].toLowerCase())).slice(0, 8) : [];
    setPicker(typed && offered.length > 0 ? { members: offered, highlighted: 0, start: field.selectionStart - typed[2].length - 1 } : null);
  }

  // Replaces the typed "@…" with the chosen member's @Name.
  function pickMember(member: Member) {
    const field = fieldRef.current!;
    const inserted = `@${member.name} `;
    field.value = field.value.slice(0, picker!.start) + inserted + field.value.slice(field.selectionStart);
    field.setSelectionRange(picker!.start + inserted.length, picker!.start + inserted.length);
    setPicker(null);
  }

  // Moves through the picker with the arrow keys, picks with Enter or Tab, and closes it with Escape.
  function handlePickerKeys(event: KeyboardEvent) {
    if (!picker) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const step = event.key === "ArrowDown" ? 1 : -1;
      setPicker({ ...picker, highlighted: (picker.highlighted + step + picker.members.length) % picker.members.length });
    } else if (event.key === "Enter" || event.key === "Tab") pickMember(picker.members[picker.highlighted]);
    else if (event.key === "Escape") setPicker(null);
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  // Picks a member with the mouse. Pressing the mouse would otherwise move the focus away and save the half-typed "@".
  function pickMemberWithMouse(event: MouseEvent, member: Member) {
    event.preventDefault();
    pickMember(member);
  }

  // Saves when the field is left, and closes the picker.
  function leaveField() {
    setPicker(null);
    saveIfChanged();
  }

  const formatted = value && <div className="rich-text">{renderRichText(value, members, myMemberId)}</div>;
  if (readOnly) {
    return (
      <div className="field full">
        <span>{label}</span>
        {formatted || <span className="muted">—</span>}
      </div>
    );
  }
  return (
    <div className="field full">
      <label htmlFor={fieldId}>{label}</label>
      <div className="format-bar" role="toolbar" aria-label="Formatting" onMouseDown={(event) => event.preventDefault()}>
        <button type="button" title="Bold" aria-label="Bold" onClick={() => format((field) => wrapSelection(field, "**", "**"))}>
          <b>B</b>
        </button>
        <button type="button" title="Bullet list" aria-label="Bullet list" onClick={() => format((field) => markLines(field, false))}>
          • List
        </button>
        <button type="button" title="Numbered list" aria-label="Numbered list" onClick={() => format((field) => markLines(field, true))}>
          1. List
        </button>
        {textColours.map((colour) => (
          <button
            key={colour}
            type="button"
            title={`${colour[0].toUpperCase()}${colour.slice(1)} text`}
            onClick={() => format((field) => wrapSelection(field, `{${colour}}`, `{/${colour}}`))}
          >
            <i className={`colour-swatch text-${colour}`} />
          </button>
        ))}
      </div>
      <div className="rich-text-input">
        <textarea
          id={fieldId}
          ref={fieldRef}
          defaultValue={showMentionsAsNames(value, members)}
          placeholder={placeholder}
          onChange={updatePicker}
          onKeyDown={handlePickerKeys}
          onBlur={leaveField}
        />
        {picker && (
          <ul className="mention-picker" role="listbox" aria-label="Mention someone">
            {picker.members.map((member, index) => (
              <li
                key={member.id}
                role="option"
                aria-selected={index === picker.highlighted}
                onMouseDown={(event) => pickMemberWithMouse(event, member)}
              >
                {member.name}
              </li>
            ))}
          </ul>
        )}
      </div>
      {formatted}
    </div>
  );
}
