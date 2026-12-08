import { useEffect, useRef, useState } from "react";
import type { Prefs } from "@platform/shared";
import { fetchPrefs, savePrefs } from "./api";

// How long the preferences wait after the last change before they are saved, like the legacy setP (line 1462).
const saveDelayMilliseconds = 1500;

// Loads the signed-in person's preferences once and keeps one copy. A change updates the copy at once and restarts
// a 1.5 second timer; when it ends the newest whole object is saved. When the load fails the copy starts empty and is never saved,
// so the saved preferences are not wiped. A pending save is sent when the person changes.
export function usePrefs(userId: number | null) {
  const [prefs, setPrefs] = useState<Prefs["prefs"] | null>(null);
  const [prefsError, setPrefsError] = useState("");
  const latestPrefs = useRef<Prefs["prefs"]>({});
  const canSave = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Loads the preferences when a person signs in, and sends their pending save when they change or leave.
  useEffect(() => {
    setPrefs(null);
    setPrefsError("");
    canSave.current = false;
    if (userId === null) return;
    let stopped = false;
    fetchPrefs(userId)
      .then((loaded) => {
        if (stopped) return;
        latestPrefs.current = loaded.prefs;
        canSave.current = true;
        setPrefs(loaded.prefs);
      })
      .catch((error: Error) => {
        if (stopped) return;
        latestPrefs.current = {};
        setPrefs({});
        setPrefsError(error.message);
      });
    return () => {
      stopped = true;
      if (saveTimer.current === null) return;
      clearTimeout(saveTimer.current);
      saveTimer.current = null;
      savePrefs(userId, latestPrefs.current).catch(() => {});
    };
  }, [userId]);

  // Sends the newest copy to the server and shows the server's message when the save is refused.
  function saveLatestPrefs(savingUserId: number) {
    saveTimer.current = null;
    savePrefs(savingUserId, latestPrefs.current)
      .then(() => setPrefsError(""))
      .catch((error: Error) => setPrefsError(error.message));
  }

  // Changes one preference and restarts the timer that saves the whole object.
  function setPref(key: string, value: unknown) {
    latestPrefs.current = { ...latestPrefs.current, [key]: value };
    setPrefs(latestPrefs.current);
    if (!canSave.current || userId === null) return;
    if (saveTimer.current !== null) clearTimeout(saveTimer.current);
    const savingUserId = userId;
    saveTimer.current = setTimeout(() => saveLatestPrefs(savingUserId), saveDelayMilliseconds);
  }

  return { prefs, prefsError, setPref };
}

// Reads a text preference, or the fallback when it is missing or not text.
export function readTextPref(prefs: Prefs["prefs"], key: string, fallback: string): string {
  const value = prefs[key];
  return typeof value === "string" ? value : fallback;
}
