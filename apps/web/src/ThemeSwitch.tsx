import { useEffect, useState } from "react";

type Theme = "auto" | "light" | "dark";

const themeChoices: { theme: Theme; label: string }[] = [
  { theme: "auto", label: "Auto" },
  { theme: "light", label: "Light" },
  { theme: "dark", label: "Dark" },
];

// Reads the theme saved in this browser, or Auto when none is saved.
function readSavedTheme(): Theme {
  const savedTheme = localStorage.getItem("theme");
  return savedTheme === "light" || savedTheme === "dark" ? savedTheme : "auto";
}

// The Auto / Light / Dark switch of the legacy top bar (F60). Auto follows the system setting.
// The choice is kept in this browser (localStorage) for now; F50 will save it per person on the server.
export function ThemeSwitch() {
  const [theme, setTheme] = useState(readSavedTheme);

  // Sets data-theme on the page root like the legacy page (none for Auto) and saves the choice.
  useEffect(() => {
    if (theme === "auto") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("theme", theme);
  }, [theme]);

  return (
    <div className="segmented-control" role="group" aria-label="Theme">
      {themeChoices.map((choice) => (
        <button key={choice.theme} type="button" aria-pressed={theme === choice.theme} onClick={() => setTheme(choice.theme)}>
          {choice.label}
        </button>
      ))}
    </div>
  );
}
