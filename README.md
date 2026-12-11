# TV Show Catalog

The starter page for a TV series catalog built with Next.js, TypeScript, and Tailwind CSS.

## Local setup

Run these commands from the project root using Node.js 24 and npm. The starter needs no environment variables.

```sh
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). On Windows PowerShell, use `npm.cmd` in place of `npm` if script execution is restricted.

## Checks

With the development server running on port 3000, run the HTTP smoke test in a second terminal.

```sh
npm test
```

Stop the development server before running the lint and production build checks.

```sh
npm run lint
npm run build
```

## Project structure

- `app/` contains the home page, root layout, and global styles.
- `tests/` contains the HTTP smoke test.
- The starter page uses a system font and CSS for its visuals.
