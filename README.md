# TV Show Catalog

A catalog of 20 TV series from TVmaze, built with Next.js, TypeScript, and Tailwind CSS.

## Local setup

Run these commands from the project root using Node.js 24 and npm. The catalog needs no environment variables. The browser must be able to reach the TVmaze API and image CDN.

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). On Windows PowerShell, use `npm.cmd` in place of `npm` if script execution is restricted.

## Checks

With the development server running on port 3000, run the HTTP smoke test and the automated Chrome regression test in a second terminal.

```sh
npm test
npm run test:browser
```

The browser test requires an installed Chrome. Set `CHROME_BIN` to its executable path if Chrome is outside its default install location. The test uses local fixtures for the TVmaze requests.

Stop the development server before running the lint and production build checks.

```sh
npm run lint
npm run build
```

## Browser checks

1. Open `http://localhost:3000/` in Chrome with the development server running.
2. Check for 20 cards in TVmaze order. Each card should show a poster and title, plus the genres, premiere year, and rating supplied by TVmaze. Scroll through the grid once to load every poster.
3. Check for the `Data from TVmaze` link below the grid.
4. Use the DevTools device toolbar to check that the grid fits a narrow phone viewport without horizontal scrolling.
5. In DevTools **Network**, select **Disable cache**. Under **Request conditions**, throttle `https://api.tvmaze.com/shows?page=0` for a few seconds. Reload and check that `Loading TV shows…` and the card placeholders give way to the catalog.
6. Change the request rule from throttling to blocking. Reload and check that `Unable to load TV shows. Please try again.` and `Try again` appear.
7. Turn off the request rule. Click `Try again` and check that the cards reappear without a page reload.
8. Check the browser console on a normal load and during recovery. Chrome reports a network failure for requests you deliberately block.
9. Stop the development server when the checks finish.

## Project structure

- `app/` contains the home page, root layout, and global styles.
- `tests/` contains the HTTP smoke test and the automated browser regression test.
- The catalog uses a system font and TVmaze posters.
