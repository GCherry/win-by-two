# Fix IPv6 Loopback Matching ('[::1]') in OAuth Endpoint Guard

**Origin:** Dec 25, 2026 — [Issue #71](https://github.com/GCherry/win-by-two/issues/71)

Update `isLoopbackHost` in `apps/server/src/shared/oauth-common.ts` to match WHATWG-bracketed IPv6 loopback `'[::1]'` (and unwrapped `'::1'`) under `assertSafeOAuthEndpoint` when `allowInsecureLocalEndpoints` is opted in, with failing-before regression tests covering both Fitbod and Google OAuth endpoint validation.

## For Future Agents

The plan file is the source of truth — a chat summary is not a handoff. Last
step of every agent, including subagents: mark checkboxes `- [x]`; set phase
status; write **Phase Summary**; record **Verification Plan** results. When all
phases are done, fill **Final Recap** and **Deployment Plan**, then archive this
file per the real-work skill (Section 3).

**Repo:** `GCherry/win-by-two` (`/home/antigravity/GCherry/win-by-two`) — read `AGENTS.md`, `docs/agents/project-profile.md`, and `CODING_STANDARDS.md` before building or testing.

**Branch:** `fix/oauth-ipv6-loopback` off `main` (`ea5705a`).

**Domain docs:** none yet (`GLOSSARY.md` and `docs/adr/` tracked in `#67`).

**Related skills:** `tdd`, `diagnosing-bugs`, `code-review`, `real-work`.

## Open Questions

| # | Question | Owner | Resolve by | Blocking? |
|---|----------|-------|------------|-----------|

### Resolved

| # | Resolution |
|---|------------|
| G1 | Resolved Dec 25, 2026 07:24:38 AM PST — (`Critical`) Update `isLoopbackHost(hostname: string)` in `apps/server/src/shared/oauth-common.ts` (shared by both `apps/server/src/fitbod/config.ts` and `apps/server/src/google/config.ts` since PR `#74`/`#59`) to normalize `const lower = hostname.toLowerCase()` and match the strict positive allowlist `lower === '127.0.0.1' \|\| lower === 'localhost' \|\| lower === '[::1]' \|\| lower === '::1'`. Add a concise invariant comment explaining that WHATWG `URL.hostname` brackets IPv6 literals (`CODING_STANDARDS.md §2, §6`). Keep `isLoopbackHost` module-private and test via the public `assertSafeOAuthEndpoint` seam (`CODING_STANDARDS.md §6`). |
| G2 | Resolved Dec 25, 2026 07:24:38 AM PST — (`Critical`) Keep `allowInsecureLocalEndpoints` opt-in (`false` by default) and strictly `http:` only. Continue rejecting `http://[::1]:9999/token` when `allowInsecureLocalEndpoints` is `false`/omitted, embedded credentials (`http://user:pass@[::1]:9999/token`), non-HTTP(S) schemes (`ftp://[::1]:9999/token`), and non-loopback IPv6/IPv4/remote hosts (`http://[::2]:9999/token`, `http://[::]:9999/token`, `http://[::ffff:127.0.0.1]:9999/token`, `http://169.254.169.254/latest`, `http://evil.example.com/oauth/token`). WHATWG `URL` automatically canonicalizes expanded IPv6 loopback (`http://[0:0:0:0:0:0:0:1]:9999/token` → `'[::1]'`). |
| G3 | Resolved Dec 25, 2026 07:24:38 AM PST — (`Critical`) Add failing-before regression tests FIRST (Red → Green) in `apps/server/src/__tests__/fitbod-oauth.test.ts` (Fitbod `assertSafeOAuthEndpoint`) and `apps/server/src/__tests__/oauth-parity.test.ts` (shared `assertSafeOAuthEndpoint` + Google `loadGoogleOAuthConfig` `explicitConfig`), covering `[::1]`, expanded `[0:0:0:0:0:0:0:1]`, `localhost`, `allowInsecureLocalEndpoints = false`, credentials, non-HTTP scheme, and non-loopback IPv6/IPv4/remote URLs. |
| G4 | Resolved Dec 25, 2026 07:24:38 AM PST — (`Low-risk`) Do not modify `isAllowedLoopbackOrigin` in `apps/server/src/app.ts` (CSRF origin allowlist for the IPv4 `127.0.0.1`-bound server) or `apps/server/src/llm/url-safety.ts` (already handles `[::1]` via `unbracketIpv6`). |
| G5 | Resolved Dec 25, 2026 07:24:38 AM PST — (`Low-risk`) Leave `#64` (active `work-started`), `#69` (`fast-check` PBT), `#73`, `#79`, `#67`, `#47`, `#46`, `#22`, and `gh-pages` / `oauth-client.json` untouched. |

## Decisions (confirmed)

| Topic | Decision |
|-------|----------|
| Canonical fix location (`G1`) | Update `isLoopbackHost(hostname: string)` in `apps/server/src/shared/oauth-common.ts` (serves both `apps/server/src/fitbod/config.ts` and `apps/server/src/google/config.ts` since PR `#74`/`#59`) to normalize `const lower = hostname.toLowerCase()` and match the strict positive allowlist `lower === '127.0.0.1' \|\| lower === 'localhost' \|\| lower === '[::1]' \|\| lower === '::1'`. Add a concise invariant comment explaining WHATWG `URL.hostname` brackets IPv6 literals (`CODING_STANDARDS.md §2, §6`). Keep `isLoopbackHost` module-private and test via the public `assertSafeOAuthEndpoint` seam (`CODING_STANDARDS.md §6`). |
| Fail-closed SSRF boundaries (`G2`) | Keep `allowInsecureLocalEndpoints` opt-in (`false` by default) and strictly `http:` only. Continue rejecting `http://[::1]:9999/token` when `allowInsecureLocalEndpoints` is `false`/omitted, embedded credentials (`http://user:pass@[::1]:9999/token`), non-HTTP(S) schemes (`ftp://[::1]:9999/token`), and non-loopback IPv6/IPv4/remote hosts (`http://[::2]:9999/token`, `http://[::]:9999/token`, `http://[::ffff:127.0.0.1]:9999/token`, `http://169.254.169.254/latest`, `http://evil.example.com/oauth/token`). Note WHATWG `URL` automatically canonicalizes expanded IPv6 loopback (`http://[0:0:0:0:0:0:0:1]:9999/token` → `'[::1]'`). |
| TDD & parity test seam (`G3`) | Add failing-before regression tests FIRST (Red → Green) in `apps/server/src/__tests__/fitbod-oauth.test.ts` (Fitbod `assertSafeOAuthEndpoint`) and `apps/server/src/__tests__/oauth-parity.test.ts` (shared `assertSafeOAuthEndpoint` + Google `loadGoogleOAuthConfig` `explicitConfig`), covering `[::1]`, expanded `[0:0:0:0:0:0:0:1]`, `localhost`, `allowInsecureLocalEndpoints = false`, credentials, non-HTTP scheme, and non-loopback IPv6/IPv4/remote URLs. |
| Out-of-scope loopback sites (`G4`) | Leave `isAllowedLoopbackOrigin` in `apps/server/src/app.ts` (CSRF origin allowlist for the IPv4 `127.0.0.1`-bound server) and `apps/server/src/llm/url-safety.ts` (already handles `[::1]` via `unbracketIpv6`) unchanged. |
| Scope exclusions (`G5`) | Leave `#64` (active `work-started`), `#69` (`fast-check` PBT), `#73`, `#79`, `#67`, `#47`, `#46`, `#22`, and `gh-pages` / `oauth-client.json` untouched. |

## Grill

**Recorded:** Dec 25, 2026 07:24:38 AM PST

### Design tree

- Shared OAuth guard location post-PR `#74`
  - Issue `#71` originally cited `apps/server/src/fitbod/config.ts:31-33`, which now delegates to `assertSafeOAuthEndpoint` in `apps/server/src/shared/oauth-common.ts` (also used by `apps/server/src/google/config.ts`). Fixing `isLoopbackHost` in `apps/server/src/shared/oauth-common.ts` fixes both providers at one canonical seam.
- WHATWG IPv6 bracket canonicalization & strict allowlist boundaries
  - Node.js 22 `new URL('http://[::1]:8765/token').hostname` returns `'[::1]'` (and `http://[0:0:0:0:0:0:0:1]:8765/token` canonicalizes to `'[::1]'`; `http://LOCALHOST:8765/token` lowercases to `'localhost'`).
  - Matching `lower === '127.0.0.1' || lower === 'localhost' || lower === '[::1]' || lower === '::1'` stays a strict positive allowlist and keeps `http://[::2]:...`, `http://[::]:...`, `http://[::ffff:127.0.0.1]:...`, `http://169.254.169.254/...`, and non-loopback `http://` rejected, while keeping embedded credentials, non-HTTP(S) schemes, and default `allowInsecureLocalEndpoints = false` rejected.
- Private helper vs exported helper seam
  - Keep `isLoopbackHost` module-private and verify behavior through the public `assertSafeOAuthEndpoint` seam (`CODING_STANDARDS.md §6`), avoiding unnecessary exports.
- `app.ts` CSRF allowlist & LLM URL guard exclusions
  - `apps/server/src/app.ts` (`isAllowedLoopbackOrigin`) guards CSRF origins for the IPv4 `127.0.0.1`-bound server — out of scope for `#71`.
  - `apps/server/src/llm/url-safety.ts` already handles bracketed `[::1]` via `unbracketIpv6` — untouched.
- Red-before-green test coverage across Fitbod & Google
  - Failing-before tests in `apps/server/src/__tests__/fitbod-oauth.test.ts` and `apps/server/src/__tests__/oauth-parity.test.ts` cover both provider wrappers and the shared `assertSafeOAuthEndpoint` function without touching unrelated tests.

### Auto-taken (Critical / Low-risk)

| # | Class | Rec | Where applied |
|---|-------|-----|---------------|
| G1 | Critical | Fix `isLoopbackHost` in shared `apps/server/src/shared/oauth-common.ts` with `toLowerCase()` and strict positive allowlist including `'[::1]'` and `'::1'`, invariant comment, and module-private scope | Decisions / Wave 1 Phase 2 |
| G2 | Critical | Preserve opt-in `allowInsecureLocalEndpoints = false`, `http:`-only loopback, credential/scheme rejection, and non-loopback IPv6/IPv4/remote rejection | Decisions / Wave 1 Phases 1–2 |
| G3 | Critical | Add failing-before Red → Green regression tests in both `fitbod-oauth.test.ts` and `oauth-parity.test.ts` | Decisions / Wave 1 Phase 1 |
| G4 | Low-risk | Leave `app.ts` `isAllowedLoopbackOrigin` and `llm/url-safety.ts` untouched | Decisions |
| G5 | Low-risk | Exclude `#64`, `#69`, `#73`, `#79`, `#67`, `#47`, `#46`, `#22`, and `gh-pages` / `oauth-client.json` | Decisions |

### Remaining (Other → Open Questions)

None (`0` unresolved `Other` recommendations). Halting at the Wave 0 Ask-First Gate (`High` risk: OAuth/SSRF guard per `docs/agents/project-profile.md`) for maintainer approval before `Engineering` edits code.

## Wave 0: Triage, Scope Lock & Wave 0 Gate <!-- serial -->

**Triggered by:** User request (`/coordinator Start the next issue you recommend us working on for this project.`) — Dec 25, 2026 07:24:38 AM PST

### Phase 0: Triage, Plan Authoring & Wave 0 Gate

Status: In Progress <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 25, 2026 07:24:38 AM PST

- [x] Verify `#71` against `main` (`ea5705a`): confirmed `isLoopbackHost` at `apps/server/src/shared/oauth-common.ts:64-66` checks `hostname === '::1'` instead of WHATWG `URL.hostname` `'[::1]'` (reproduced via `node -e "console.log(new URL('http://[::1]:8765/token').hostname)"` -> `"[::1]"`).
- [x] Author `plans/oauth-ipv6-loopback.md` with same-turn `## Grill` pass (`G1`–`G5` locked; `0` blocking Open Questions) and index it in `plans/README.md`.
- [x] Triage and claim Issue `#71` (`@me`, `ready-for-agent`, `work-started`, remove `needs-triage`, post AI-disclaimer Agent Brief + Wave 0 kickoff comment).
- [ ] Obtain maintainer Wave 0 approval to proceed to `Engineering` (`High`-risk Ask-First Gate for OAuth/SSRF guard per `docs/agents/project-profile.md`) and confirm merge authorization policy for `main`.

#### Verification Plan

- `node scripts/validate-repo.mjs` exits `0` (`Plan Indexes` `[PASS]`, `Relative Markdown Links` `[PASS]`, `Debug Probe Scan` `[PASS]`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --role planner --root /home/antigravity/GCherry/win-by-two --base main` exits `0`.
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-clean --root /home/antigravity/GCherry/win-by-two` exits `0`.
- `gh issue view 71 --repo GCherry/win-by-two --json assignees,labels,comments` shows `assignees: ["GCherry"]`, labels including `bug`, `priority: soon`, `ready-for-agent`, `work-started` (no `needs-triage`), and `comments: 1`.

#### Phase Summary

_(write when phase completes)_

## Wave 1: Red Regression Tests, Guard Fix & Verification <!-- serial -->

**Triggered by:** Agent (`Planner`) — Dec 25, 2026 07:24:38 AM PST

### Phase 1: Failing-Before Red Regression Tests

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 25, 2026 07:24:38 AM PST

- [ ] Ensure `node_modules` is installed (`pnpm install --frozen-lockfile` if absent).
- [ ] Add IPv6 `[::1]`, expanded `[0:0:0:0:0:0:0:1]`, `localhost`, and negative fail-closed tests (`allowInsecureLocalEndpoints = false`, embedded credentials, `ftp://`, `[::2]`, `[::]`, `[::ffff:127.0.0.1]`, `169.254.169.254`, remote `http://`) to `apps/server/src/__tests__/fitbod-oauth.test.ts` (Fitbod `assertSafeOAuthEndpoint`).
- [ ] Add matching shared `assertSafeOAuthEndpoint` and Google `loadGoogleOAuthConfig` `explicitConfig` tests in `apps/server/src/__tests__/oauth-parity.test.ts`.
- [ ] Run targeted vitest against unmodified `apps/server/src/shared/oauth-common.ts` and record exact failing-before Red output.

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/fitbod-oauth.test.ts src/__tests__/oauth-parity.test.ts` exits `1` before editing `apps/server/src/shared/oauth-common.ts`, failing specifically on bracketed IPv6 loopback (`http://[::1]:9999/token` and expanded `http://[0:0:0:0:0:0:0:1]:9999/token`).

#### Phase Summary

_(write when phase completes)_

### Phase 2: Implement Guard Fix, Full Verification & Plan Write-Back

Status: Not Started <!-- Not Started | In Progress | Complete | Abandoned -->
**Triggered by:** Agent (`Planner`) — Dec 25, 2026 07:24:38 AM PST

- [ ] Update `isLoopbackHost` in `apps/server/src/shared/oauth-common.ts` per `G1`/`G2` (normalize with `toLowerCase()`, match strict positive allowlist `127.0.0.1`, `localhost`, `[::1]`, `::1`, add concise WHATWG `URL.hostname` invariant comment, keep module-private).
- [ ] Re-run targeted vitest (`fitbod-oauth.test.ts` and `oauth-parity.test.ts`) and verify exit `0`.
- [ ] Run full `pnpm verify` (`lint`, `typecheck`, `build`, `test`, `validate:repo`) and verify exit `0`.
- [ ] Run `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` and verify exit `0`.
- [ ] Self-review `git diff main`, complete plan write-back (`- [x]`, statuses, **Phase Summary**, **Verification Plan** results, **Final Recap**, **Deployment Plan**), sync issue `#71` checkboxes, and hand off to independent `Reviewer` (`L2`) → `Planner` `Acceptance Check` (`T4`) → `Release` (`T5`).

#### Verification Plan

- `pnpm --filter @wb2/server exec vitest run src/__tests__/fitbod-oauth.test.ts src/__tests__/oauth-parity.test.ts` exits `0`.
- `pnpm verify` exits `0` (`eslint`, `typecheck`, `build`, `test`, `validate:repo`).
- `python3 /home/antigravity/GCherry/chill-hq/bin/guard.py --check-probes --root /home/antigravity/GCherry/win-by-two` exits `0`.

#### Phase Summary

_(write when phase completes)_

## Final Recap

_(write when all phases complete)_

## Deployment Plan

_(write when all phases complete)_
