# Release checkpoints

## v1.5.0 — 2026-12-18

| Check | Result | Evidence |
|---|---|---|
| Host Firefox user acceptance | skipped by user | The user explicitly approved skipping the manual host Firefox check and proceeding with v1.5.0 only. No host check was performed; browser version and result are not applicable |
| Pre-tag candidate | verified | `c2bcc2bf081ba8fe04eedfd0e5394ee8739f54f0` contains the UI changes, regression coverage and bilingual changelog |
| Independent review | addressed | A separate Codex session reviewed the uncommitted UI and tests against `e08f5eb`. Fixed stale search, import and tag responses, save recovery, metadata and login races, image retries and the landscape bulk menu. Regression cases passed in both browsers |
| Go, static analysis and JavaScript | passed | Go 1.26.4: `CGO_ENABLED=0 go test ./...`, `go vet ./...`, `scripts/run-static-analysis.sh` (staticcheck v0.7.0 and gosec 2.28.0); `node --check` for the application and new spec; `git diff --check` |
| Firefox Playwright suite | passed after fixture correction | Playwright 1.65.1, Firefox 159.0: 31 passed initially, Chromium-only mobile snapshot skipped. Firefox's fill emitted compositionend; the corrected IME case passed separately. All 32 applicable scenarios passed |
| Chromium Playwright suite | passed | Chromium Headless Shell 159.0.8154.6: 33 passed, including mobile and IME coverage |
| Visual review and bulk actions | passed | Debian 13, Playwright fonts, Japanese font selection. The original list and mobile images passed unchanged. Only the upward-opening menu and fixed bar required new Firefox and Chromium baselines. Rechecked affected cases in both browsers after preserving checkbox access on menu close at 568×320 |
| 404-check browser E2E | passed | Both browsers exercised progress, completion, image replacement and the saved timestamp with a loopback fixture and disposable database |
| Linux and macOS amd64 and arm64 builds | passed | All four locally built binaries passed checksum verification |

## v1.4.0 — 2026-11-19

| Check | Result | Evidence |
|---|---|---|
| Host Firefox user acceptance | skipped by user | The user explicitly requested skipping the host Firefox check for v1.4.0 |
| Pre-tag candidate | verified | `d7ac1a756db875681c95a04c4fd88cc862202f42` contains the application and release notes verified below |
| Go tests, vet, and static analysis | passed | `CGO_ENABLED=0 go test ./...` passed on Go 1.26.4 and 1.27.2. `go vet ./...` and `scripts/run-static-analysis.sh` passed on Go 1.26.4 |
| JavaScript syntax and diff checks | passed | `node --check static/js/app.js`, `node --check e2e/authenticated-ui.spec.js`, and `git diff --check` |
| SQLite upgrade compatibility | passed | A disposable WAL database written using SQLite 3.51.3 passed the integrity check, preserved its bookmark and tag, and could be updated and reopened using SQLite 3.54.1 |
| Firefox Playwright suite | passed | Playwright 1.65.1 and Firefox 159.0. Eight passed and the Chromium-only mobile baseline was skipped |
| Chromium Playwright suite | passed | Playwright 1.65.1 and Chromium 159.0.8154.6. Nine passed, including the mobile baseline |
| 404-check browser E2E | passed | The dedicated Firefox test verified thumbnail delivery and replacement by `/404.svg`, the progress and completion messages, and the saved update timestamp |
| Linux and macOS amd64 and arm64 builds | passed | Four CGO-free binaries built with Go 1.26.4 and verified with `sha256sum -c SHA256SUMS`. Both Linux binaries had no `PT_INTERP` or `PT_DYNAMIC` segments |

## v1.3.1 — 2026-10-09

| Check | Result | Evidence |
|---|---|---|
| Host Firefox user acceptance | skipped by user | User explicitly requested skipping this manual check for v1.3.1; no host Firefox approval is claimed |
| Automated pre-tag candidate | passed | Candidate `cdd6b1d36f76fd1ee324dfba4877be5808677423`; merge `fd20b981925f632690acfb9c57e448cb8199b609` contains identical application sources, embedded static files, and release workflow |
| Proxy login regression | passed | A client locked after five failures does not block another client's correct login through the same trusted proxy; the first client remains locked; untrusted peers cannot select the client IP using forwarding headers |
| `CGO_ENABLED=0 go test ./...` | passed | Local pre-tag gate using Go 1.26.4 |
| `go vet ./...` | passed | Local pre-tag gate using Go 1.26.4 |
| Local static analysis | passed | `scripts/run-static-analysis.sh`; staticcheck and gosec completed with zero findings using the documented exclusions |
| JavaScript syntax and diff checks | passed | `node --check static/js/app.js` and `git diff --check` |
| Firefox Playwright suite | passed | 8 passed and 1 Chromium-only mobile baseline skipped; includes login, authenticated UI, bookmark operations, and the 404-check flow |
| Linux/macOS amd64/arm64 builds | passed | Four CGO-free binaries built with Go 1.26.4; all passed `sha256sum -c SHA256SUMS`; Linux ELF files contain neither PT_INTERP nor PT_DYNAMIC |
| Independent fix review | passed | No remaining findings in the trusted-proxy change after the IPv6 scoped-peer regression was addressed |
| Fix pull-request CI | passed | [run #59](https://forge.harakara.site/littleisland/shirushi/actions/runs/59) completed successfully for candidate `cdd6b1d36f76fd1ee324dfba4877be5808677423`; [PR #9](https://forge.harakara.site/littleisland/shirushi/pulls/9) merged |
| Pre-tag checkpoint CI | passed | [run #60](https://forge.harakara.site/littleisland/shirushi/actions/runs/60) completed successfully for checkpoint commit `e85deadaf56854df3355d9f3cbd412f4a8169d20`; [PR #10](https://forge.harakara.site/littleisland/shirushi/pulls/10) merged |
| Published tag tree | passed | Annotated tag `v1.3.1` targets `3736407d9029d04c788ca7cfb1cb482570e1bebf`; application sources, embedded static files, and the release workflow match the tested candidate |
| Forgejo release workflow | passed | [run #61](https://forge.harakara.site/littleisland/shirushi/actions/runs/61) completed successfully for tag `v1.3.1` |
| Four binaries and `SHA256SUMS` | passed | [v1.3.1 release](https://forge.harakara.site/littleisland/shirushi/releases/tag/v1.3.1); all four publicly downloaded binaries matched `SHA256SUMS`; Linux amd64/arm64 ELF architectures were verified, with neither PT_INTERP nor PT_DYNAMIC |
| Release configuration guidance | passed | Public release notes explain setting `SHIRUSHI_TRUSTED_PROXIES` to the Caddy IP for separate-LXC and separate-host deployments |

## v1.3.0 — 2026-08-26

| Check | Result | Evidence |
|---|---|---|
| Host Firefox user acceptance | passed | User approved candidate commit `5bb5c46c1d08023a09114789cc3c13ccecbb462e` for proposed tag `v1.3.0` using Firefox 154 on the host |
| Final pre-tag tree | passed | `main` commit `b143256ce869803a03a4f1ef05409b32a5c1f3fa`; application Go sources, embedded static files, and the release workflow are unchanged from the user-approved candidate |
| Automated pre-tag candidate | passed | checks below ran against committed release-preparation tree `69ce52cd2da52c406f745e13ca27ff90d924ee90`; subsequent changes are limited to checkpoint/release documentation, local static-analysis tooling, and merge metadata |
| `CGO_ENABLED=0 go test ./...` | passed | local pre-tag gate |
| `go vet ./...` | passed | local pre-tag gate |
| Firefox Playwright suite | passed | 8 passed and 1 Chromium-only mobile baseline skipped; login, authenticated UI, interaction regressions, and the 404-check flow verified |
| Chromium Playwright suite | passed | all 9 tests passed, including the mobile baseline and 404-check flow |
| 404-check browser E2E | passed | repository-local Firefox Playwright Test verified running progress, disabled button, completion dialog, `/404.svg`, non-null `modified_at`, and zero unexpected authenticated-page console errors |
| Linux/macOS amd64/arm64 builds | passed | four CGO-free binaries built locally; Linux binaries verified statically linked and all files passed `sha256sum -c SHA256SUMS` |
| Local static analysis | passed | staticcheck 2026.1 and gosec 2.28.0 completed with zero findings; gosec used the documented local exclusions |
| Main branch CI | passed | [run #47](https://forge.harakara.site/littleisland/shirushi/actions/runs/47) completed successfully for `b143256ce869803a03a4f1ef05409b32a5c1f3fa` |
| Forgejo native Actions logs | passed | Forgejo `16.0.2`; `fja ci logs --tag v1.2.1` retrieved run #30 through `native_actions_run_logs` with HTTP 200 |
| Forgejo release workflow | passed | [run #51](https://forge.harakara.site/littleisland/shirushi/actions/runs/51) completed successfully for tag `v1.3.0` targeting `41dc1dc88e5045ad50d571270a41622675785bf9` |
| Four binaries and `SHA256SUMS` | passed | [v1.3.0 release](https://forge.harakara.site/littleisland/shirushi/releases/tag/v1.3.0); all downloaded binaries passed `sha256sum -c SHA256SUMS`, and both Linux binaries were verified statically linked |

## v1.2.1 — 2026-08-19

| Check | Result | Evidence |
|---|---|---|
| `CGO_ENABLED=0 go test ./...` | passed | local pre-tag gate |
| `go vet ./...` | passed | local pre-tag gate |
| `staticcheck ./...` | passed | local pre-tag gate |
| Linux/macOS amd64/arm64 builds | passed | four CGO-free binaries built locally; `SHA256SUMS` verified with `sha256sum -c` |
| Provided live URL set | passed | two non-404 URLs returned 200 and nine expected 404 URLs returned 404 with the production `Accept` header |
| 404-check browser E2E | passed | `ai-dev` managed headless Chromium: running progress/disabled button, completion, `/404.svg`, `modified_at`, completed counters, and zero authenticated-page console errors verified |
| Race test | not selected | C compiler is not installed in `ai-dev`; user approved release without race |
| Forgejo release workflow | passed | [run #30](https://forge.harakara.site/littleisland/shirushi/actions/runs/30) completed successfully for tag `v1.2.1` |
| Four binaries and `SHA256SUMS` | passed | [v1.2.1 release](https://forge.harakara.site/littleisland/shirushi/releases/tag/v1.2.1); all downloaded binaries passed `sha256sum -c SHA256SUMS` |

## v1.2.0 — 2026-08-19

| Check | Result | Evidence |
|---|---|---|
| `CGO_ENABLED=0 go test ./...` | passed | local pre-tag gate |
| `go vet ./...` | passed | local pre-tag gate |
| `staticcheck ./...` | passed | local pre-tag gate |
| Linux/macOS amd64/arm64 builds | passed | four CGO-free binaries built locally; `SHA256SUMS` verified with `sha256sum -c` |
| 404-check browser E2E | passed | `ai-dev` managed headless Chromium: running progress/disabled button, completion, `/404.svg`, `modified_at`, and zero console errors verified |
| Race test | not selected | C compiler is not installed in `ai-dev`; user approved release without race |
| Forgejo release workflow | passed | [run #27](https://forge.harakara.site/littleisland/shirushi/actions/runs/27) completed successfully for tag `v1.2.0` |
| Four binaries and `SHA256SUMS` | passed | [v1.2.0 release](https://forge.harakara.site/littleisland/shirushi/releases/tag/v1.2.0); all downloaded binaries passed `sha256sum -c SHA256SUMS` |
