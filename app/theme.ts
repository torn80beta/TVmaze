export const themeStorageKey = "tvmaze-theme";

export const initializeTheme = `
  (() => {
    let storedTheme;
    try {
      storedTheme = localStorage.getItem(${JSON.stringify(themeStorageKey)});
    } catch {
      // The initial HTML already selects the dark theme.
      return;
    }

    if (storedTheme === "light") {
      document.documentElement.dataset.theme = "light";
    }
  })();
`;
