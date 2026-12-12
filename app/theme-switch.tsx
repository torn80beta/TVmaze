"use client";

import { useSyncExternalStore } from "react";
import { themeStorageKey } from "./theme";

function readDarkTheme() {
  return document.documentElement.dataset.theme !== "light";
}

function subscribeToTheme(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}

function readServerTheme() {
  return true;
}

export default function ThemeSwitch() {
  const dark = useSyncExternalStore(subscribeToTheme, readDarkTheme, readServerTheme);

  function toggleTheme() {
    const theme = readDarkTheme() ? "light" : "dark";
    document.documentElement.dataset.theme = theme;

    try {
      localStorage.setItem(themeStorageKey, theme);
    } catch {
      // Keep the current page usable when storage is unavailable.
    }
  }

  return (
    <button
      aria-checked={dark}
      aria-label="Dark theme"
      className="theme-switch"
      onClick={toggleTheme}
      role="switch"
      type="button"
    >
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5" />
      </svg>
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
        <path d="M20.9 13.35A9 9 0 0 1 10.65 3.1 9 9 0 1 0 20.9 13.35Z" />
      </svg>
    </button>
  );
}
