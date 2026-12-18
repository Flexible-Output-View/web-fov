# FOV Backend - Quality Tools Summary

The tools that check the quality of `web-fov`, and where each one is configured.

| Tool | What it checks | Configuration | Runs in CI |
| :--- | :--- | :--- | :--- |
| Jest | Backend tests | `backend/jest.config.js` | `backend-tests.yml` |
| Karma and Jasmine | Frontend tests | `fov-angular/karma.conf.js` | `angular-tests.yml` |
| Codecov | Coverage of the project and of each pull request | `codecov.yml` | Both |
| ESLint | Backend code style | `backend/.eslintrc.json` | `backend-tests.yml` |
| Prettier | Frontend formatting | `fov-angular/.prettierrc.json` | `angular-tests.yml` |
| Integration test | A real stream, from FOV Software to the API | `.github/scripts/FOV/` | `fov-integration-test.yml` |
| axe-core | Accessibility of the pages | `fov-angular/a11y/audit.mjs` | `fov-frontend-accessibility-audit.yml` |
| Dependency-Track | Known vulnerabilities in the dependencies | [DEPENDENCY-TRACK.md](https://github.com/Flexible-Output-View/web-fov/blob/dev/DOCUMENTS/DEPENDENCY-TRACK.md) | `dependency-track.yml` |
| Commit lint | Prefix of the commit messages | `.github/scripts/FOV/commit_lint.sh` | `fov-commits.yml` |

---

## Test Figures

Measured on December 13, 2026, on `dev` (`f935d8f`).

| | Tests | Lines | Branches |
| :--- | :--- | :--- | :--- |
| Backend | 382 unit tests and 7 PostgreSQL integration tests, in 27 files | 96.6% | 89.9% |
| Frontend | 699 tests | 98.6% | 89.2% |

CI refuses a change that brings lines, branches, functions or statements below 80%.

---

## Read More

- [QA Checklist](QA-CHECKLIST.md): what to check before a commit, a merge and a release
- [Development Guide](DEVELOPMENT.md#writing-tests): how to write a test
- [Testing Policy](https://flexible-output-view.github.io/documentation-fov/testing_policy.html): what we test, and the targets
- [Code Quality Measurements](https://flexible-output-view.github.io/documentation-fov/code_quality.html): results and technical debt

---

**Last updated:** December 13, 2026
