# FOV Backend - QA Checklist

What we check before a commit, before a merge and before a release. The rules behind this list are in the [Testing Policy](https://flexible-output-view.github.io/documentation-fov/testing_policy.html).

---

## Before a Commit

- [ ] `npm run lint` shows no error
- [ ] `npm run test:coverage` passes, with the global coverage at 80% or more
- [ ] The new code has tests, including the error cases
- [ ] SQL queries use `?` and an array of values, never joined strings
- [ ] Every value received by a route is checked
- [ ] No password, key or token in the code or in the logs
- [ ] The commit message starts with an accepted prefix (`ADD`, `FEAT`, `UPDATE`, `FIX`, `RM`, `DOCS`, `REFACT`, `TEST`, `MERGE`)

## Before a Merge

- [ ] The pull request targets `dev`
- [ ] CI is green
- [ ] Another team member has read the code and tried it on their machine: see [Code Review](https://flexible-output-view.github.io/documentation-fov/code_review.html)
- [ ] The documentation is updated when the behavior changes (`src/swagger.js` for the API)

## Before a Release

- [ ] `npm audit` was read, and the remaining warnings are known
- [ ] The scenarios of `beta_test_plan.md` were replayed by hand with FOV Software and a real browser
- [ ] The database was saved: see [Backup and Restore](DEPLOYMENT.md#backup-and-restore)
- [ ] New settings were added to the GitHub environments of the server
- [ ] The [Changelog](CHANGELOG.md) describes the version
- [ ] The same version tag is created on `web-fov` and `obs-studio-fov`

## After a Deployment

```bash
curl https://fovapp.live/api/health     # {"ok":true,"db":"up",...}
```

- [ ] The home page shows the demo stream, and the player shows its tracks
- [ ] Login and chat work
- [ ] `docker compose logs backend` shows no repeated `ERROR` line

---

## Continuous Integration

The workflow `.github/workflows/backend-tests.yml` runs on every push that changes `backend/` and on every pull request to `main` or `dev`:

1. Start PostgreSQL and install the dependencies (`npm ci`)
2. Load `fovwebdb.sql`
3. Unit tests with coverage (`npm run test:coverage`)
4. Integration tests (`npm run test:integration`)
5. Send the coverage to Codecov
6. Code style (`npm run lint`)

All the workflows: [Continuous Integration](https://flexible-output-view.github.io/documentation-fov/docs-web/continuous_integration.html).

### Coverage targets

| Scope | Lines | Branches | Checked by |
| :--- | :--- | :--- | :--- |
| Whole backend | 80% | 80% | CI: `jest.config.js` and Codecov |
| Critical path | 90% | 80% | The reviewer, on the Codecov report |

### Branch protection

The ruleset `Don't push to main` protects `main`. `scripts/apply-main-ruleset.sh` applies it again if needed.

- A pull request with one approval is required
- Three checks must pass: `test-and-lint`, `test` and `FOV - E2E Integration Test`
- No direct push, no deletion

---

## When a Check Fails

| Failure | What to do |
| :--- | :--- |
| Tests | Run the failing file alone: `npm test -- users.test.js` |
| Code style | `npm run lint:fix`, then `npm run lint` |
| Coverage | Open `coverage/lcov-report/index.html`, find the red lines, add tests for them |
| Commit format | Rename the commit with `git commit --amend`, or `git rebase` for an older one |

---

**Last updated:** December 13, 2026
