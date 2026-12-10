import { useEffect, useLayoutEffect, useState } from "react";
import type { Prefs } from "@platform/shared";

type Theme = "auto" | "light" | "dark";

const themeChoices: { theme: Theme; label: string }[] = [
  { theme: "auto", label: "Auto" },
  { theme: "light", label: "Light" },
  { theme: "dark", label: "Dark" },
];

// Turns a saved value into a theme, or null when it is not one of the three choices.
function toTheme(value: unknown): Theme | null {
  return value === "auto" || value === "light" || value === "dark" ? value : null;
}

// Reads the copy of the theme kept in this browser, or Auto when none is kept or storage is off.
function readDeviceTheme(): Theme {
  try {
    return toTheme(localStorage.getItem("theme")) ?? "auto";
  } catch {
    return "auto";
  }
}

type ThemeSwitchProps = {
  prefs: Prefs["prefs"] | null;
  prefsError: string;
  setPref: (key: string, value: unknown) => void;
};

// The Auto / Light / Dark switch of the legacy top bar (F60). Auto follows the system setting.
// The choice is saved with the signed-in person's preferences under `theme` (F50, legacy P('theme') line 3902); the
// server value is applied when a person signs in or the user changes, and Auto when they saved none, as legacy does,
// so one person's theme never carries over to the next. While the preferences show an error the theme on screen stays.
// This browser keeps a copy only to paint the first frame before the preferences load.
export function ThemeSwitch({ prefs, prefsError, setPref }: ThemeSwitchProps) {
  const [theme, setTheme] = useState(readDeviceTheme);
  const savedTheme = prefs && !prefsError ? (toTheme(prefs.theme) ?? "auto") : null;

  // Applies the person's saved theme once their preferences load or change.
  useEffect(() => {
    if (savedTheme !== null) setTheme(savedTheme);
  }, [savedTheme]);

  // Sets data-theme on the page root like the legacy page (none for Auto) and keeps the copy in this browser.
  // It runs before the browser paints, so a dark theme never shows one light frame first.
  useLayoutEffect(() => {
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("theme", theme);
    } catch {
      return;
    }
  }, [theme]);

  // Shows the chosen theme at once and saves it with the preferences when a person is signed in.
  function chooseTheme(chosenTheme: Theme) {
    setTheme(chosenTheme);
    if (prefs) setPref("theme", chosenTheme);
  }

  return (
    <div className="segmented-control" role="group" aria-label="Theme">
      {themeChoices.map((choice) => (
        <button key={choice.theme} type="button" aria-pressed={theme === choice.theme} onClick={() => chooseTheme(choice.theme)}>
          {choice.label}
        </button>
      ))}
    </div>
  );
}
