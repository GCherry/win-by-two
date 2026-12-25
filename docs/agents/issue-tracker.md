# Issue tracker: GitHub

Issues and specs for this repo live in GitHub (`GCherry/win-by-two`). Use the `gh` CLI (or configured GitHub MCP tools) for all operations.

## Issue Lifecycle & Hygiene (Required when working an issue)

1. **Claim & Kickoff:** Assign the issue to `@me`, apply `work-started`, and comment with the `plans/<slug>.md` path, target branch, and locked scope summary.
2. **In-Flight Progress:** Update `- [ ]` checkboxes in the issue body to `- [x]` as criteria are verified, and post concise wave/PR updates.
3. **Pull Request & Closure:** Include `Closes #<number>` in the PR body, verify all acceptance checkboxes are `- [x]`, remove `work-started` on merge or direct closure (`gh issue edit <number> --remove-label work-started`), and archive completed `plans/<slug>.md` files to `plans/archive/<slug>.md`.

## Pull requests as a triage surface

**PRs as a request surface: no.**
