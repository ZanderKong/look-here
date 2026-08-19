# DSH Adaptation Baseline

Recorded at the start of the DeepSeek Harness adaptation. This file preserves
the source baseline used to verify that the DSH port did not weaken the Chrome
extension's existing behavior.

## Repository

| Field | Value |
|---|---|
| Source repository | ZanderKong/whats-this-again (Chrome extension) |
| Commit | `e3f385c40363a363951a206523c205efb2eda6bd` |
| DSH repository | ZanderKong/look-here |
| Version | 0.5.3 |
| Recorded | 2026-08-18 |

## Environment

| Field | Value |
|---|---|
| Node | v22.22.3 |
| OS | darwin |
| DSH CLI | not installed locally (will pin via `npx @deepseek-ai/dsh` in Phase 2) |
| DSH home | `~/.dsh` (web profile exists) |

## Check results

### `npm run validate`

```
Extension validation passed.
✓ JavaScript syntax OK for all entry scripts
```

Exit code: 0

### `npm test`

```
# tests 54
# pass 54
# fail 0
# skipped 0
```

Exit code: 0

### `npm run check` (validate + test)

Exit code: 0 — all green.

## Test inventory (regression barrier)

- tests/annotation-format.test.mjs
- tests/annotation-match.test.mjs
- tests/annotation-state.test.mjs
- tests/annotation-storage.test.mjs
- tests/content-performance.test.mjs
- tests/content-ui.test.mjs
- tests/onboarding-state.test.mjs
- tests/panel-layout.test.mjs
- tests/ui-contract.test.mjs

None of these tests may be deleted or weakened to make DSH work.
