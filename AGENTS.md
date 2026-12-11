# Repository Guidelines

## Project Structure

When adding the first project, document its source, test, and asset locations in the README. Keep related code together and give runnable examples descriptive names. Store fixtures near the tests that use them. If you add an experiment, document its entry point, required inputs, and expected output so another contributor can reproduce it.

## Build, Test, and Development Commands

Add copyable commands to the README with the first runnable code. Specify the working directory, runtime version, dependency installation, and any required environment variables. Include the commands to run the project and its tests locally. If the project introduces a build, formatter, or linter, document those commands too. Verify the setup from a clean checkout before asking others to use it.

Always stop any local server you start for verification as soon as the checks finish, even if a check fails. Verify that the server has stopped before reporting the results.

## Coding Style and Testing

Follow the indentation, naming, and formatting conventions of the code you edit. When introducing a language, use its conventional style and document any formatter or linter configuration you add. Name tests after the behavior they verify. Cover changed behavior with focused tests and document the command for running the full suite. Use small, deterministic fixtures so routine tests can run locally.

## Commits and Pull Requests

Write short, imperative commit subjects, such as `Add experiment setup instructions`. Keep each pull request focused and summarize what changed, why, and how you verified it. Link related issues when available and include screenshots for visible UI changes.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
