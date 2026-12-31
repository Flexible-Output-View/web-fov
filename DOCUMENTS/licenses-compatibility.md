# License Compatibility Report — MIT Project (`web-fov`)

**Date:** 2026-12-13: indirect dependencies, Docker images and demo videos checked; `morgan` removed, `prettier` added, versions read again from `package-lock.json`. Full report of 2026-12-12 (supersedes the 2026-09-24 report, which listed removed packages — `node-av`, `node-media-server`, `srt`, `@types/pg` — and missed `express-rate-limit`, `helmet`, `socket.io`, `@jest/globals`, `socket.io-client`, `axe-core` and `playwright-core`)
**Project license:** MIT License (`LICENSE` in this repository)
**Scope:** the 39 direct dependencies of the backend and the frontend, one by one; their [indirect dependencies](#indirect-dependencies), by license; and what we use [outside npm](#outside-npm)
**Method:** `backend/package.json` + `fov-angular/package.json` declarations, resolved versions and `license` fields read from `package-lock.json` and the installed `node_modules/*/package.json` on 2026-12-12

## Ownership

- **This repository's code** (backend, frontend, demo publisher, scripts, Dockerfiles): **MIT License, Copyright (c) 2025 Lucas Loustalot**, as stated in the `LICENSE` file. Team contributions merged into this repository are distributed under the same MIT license; there is no contributor license agreement.
- **Third-party dependencies** remain the property of their own authors and are used under their own licenses (tables below). Using them does not transfer their copyright, and the MIT license of this repository does not relicense them.
- The OBS fork (`obs-studio-fov`) and this documentation are separate repositories with their own licenses (GPL-2.0-or-later and CC BY-SA 4.0 respectively) — see [Licenses and Ownership](https://flexible-output-view.github.io/documentation-fov/presentation.html#licenses-and-ownership) and, for the fork's dependencies, `docs/licenses.md` in `obs-studio-fov`.

## What each license allows, requires and forbids

| License | Allows | Requires | Forbids / limits |
| :--- | :--- | :--- | :--- |
| **MIT** | Use, copy, modify, merge, publish, distribute, sublicense and sell the software, privately or commercially, including inside proprietary products | Include the copyright notice and the license text in every copy or substantial portion | Nothing else: no warranty, authors not liable. You may not remove notices, and the license grants no trademark rights over the holders' names |
| **BSD-2-Clause** | Same as MIT (use, modify, distribute, privately or commercially, source or binary) | Keep the copyright notice, conditions and disclaimer in source and binary redistributions | Nothing else: no warranty, no liability |
| **BSD-3-Clause** | Same as BSD-2-Clause | Same as BSD-2-Clause | Additionally: contributor names may not be used to endorse or promote derived products without written permission |
| **Apache-2.0** | Use, modify, distribute, privately or commercially, with an express patent grant from contributors | Include the license text, keep copyright and NOTICE attributions, state significant changes to modified files | No trademark rights; patent litigation against users terminates your patent grant. Modified files keep Apache-2.0, but the rest of a larger MIT work is unaffected |
| **MPL-2.0** (only `axe-core`, dev tooling) | Use, modify, distribute, and combine with other code (including MIT) in a larger work | Files under MPL-2.0 must stay under MPL-2.0: modifications to those files must be made available in source form with license notices | Cannot apply MPL terms to non-MPL code around it, nor remove its notices. Because `axe-core` is only used by the local accessibility audit (`fov-angular/a11y/audit.mjs`) and is never shipped in the built frontend, it creates no obligation for the distributed application |

## Verdict: ✅ Compatible

All 39 direct dependencies use permissive licenses (`MIT`, `BSD-2-Clause`, `BSD-3-Clause`, `Apache-2.0`) — plus one dev-only MPL-2.0 tool (`axe-core`) that is not distributed — which are all **compatible with distribution of this project under MIT**. No `GPL / AGPL / LGPL / SSPL / proprietary / CC-BY-NC` found, in direct or indirect dependencies.

**Obligations:** preserve copyright + license notices when distributing (including Docker images / `dist/` builds). For `Apache-2.0` packages also preserve NOTICE files if present and document modifications.

## Backend — `backend/` (`fov-backend@0.1.0`)

### Production dependencies (11)

| Package | Resolved version | License (SPDX) | MIT-compatible? | Notes |
|---|---|---|---|---|
| bcryptjs | 3.0.3 | BSD-3-Clause | Yes | Permissive; keep notices. Contributor names may not be used for endorsement. |
| cors | 2.8.6 | MIT | Yes | Verified lock + installed agree. |
| dotenv | 18.0.9 | BSD-2-Clause | Yes | Verified. Keep copyright notice. |
| express | 4.22.3 | MIT | Yes | Verified. |
| express-rate-limit | 7.5.1 | MIT | Yes | Verified. |
| helmet | 8.3.1 | MIT | Yes | Verified. |
| jsonwebtoken | 9.0.3 | MIT | Yes | Verified. |
| node-fetch | 3.3.2 | MIT | Yes | Verified. |
| pg | 8.23.0 | MIT | Yes | Postgres driver. Verified. |
| socket.io | 4.8.4 | MIT | Yes | Verified. |
| swagger-ui-express | 5.0.1 | MIT | Yes | Serves `swagger-ui` (Apache-2.0, transitive) at runtime — still compatible, keep notices. |

### Dev dependencies (6, not shipped to production)

| Package | Resolved version | License (SPDX) | MIT-compatible? | Notes |
|---|---|---|---|---|
| @jest/globals | 29.7.0 | MIT | Yes | Verified. Test-only. |
| eslint | 8.57.1 | MIT | Yes | Verified. Build/lint tool only. |
| jest | 29.7.0 | MIT | Yes | Verified. Test runner only. |
| jest-mock-extended | 4.0.2 | MIT | Yes | Verified. Test-only. |
| nodemon | 3.1.14 | MIT | Yes | Verified. Dev-only. |
| supertest | 6.3.4 | MIT | Yes | Verified. Test-only. |

Backend total: 15× MIT, 1× BSD-2-Clause, 1× BSD-3-Clause (17 packages).

## Frontend — `fov-angular/` (`fov-angular`, `private: true`)

### Production dependencies (10)

| Package | Resolved version | License (SPDX) | MIT-compatible? | Notes |
|---|---|---|---|---|
| @angular/common | 20.3.34 | MIT | Yes | Resolved from lockfile (declared `^20.3.16`). |
| @angular/compiler | 20.3.34 | MIT | Yes | — |
| @angular/core | 20.3.34 | MIT | Yes | — |
| @angular/forms | 20.3.34 | MIT | Yes | — |
| @angular/platform-browser | 20.3.34 | MIT | Yes | — |
| @angular/router | 20.3.34 | MIT | Yes | — |
| hls.js | 1.7.4 | Apache-2.0 | Yes | Keep copyright + license notice. |
| rxjs | 7.8.2 | Apache-2.0 | Yes | Keep notices. |
| socket.io-client | 4.8.4 | MIT | Yes | Verified. |
| zone.js | 0.15.1 | MIT | Yes | — |

### Dev dependencies (12, not shipped in `dist/`)

| Package | Resolved version | License (SPDX) | MIT-compatible? | Notes |
|---|---|---|---|---|
| @angular/build | 20.3.16 | MIT | Yes | Build-only (pinned, differs from the resolved 20.3.34 of the runtime Angular packages). |
| @angular/cli | 20.3.43 | MIT | Yes | Build-only. |
| @types/jasmine | 5.1.15 | MIT | Yes | Types only. |
| axe-core | 4.11.4 | MPL-2.0 | Yes (dev-only) | Accessibility audit tool (`a11y/audit.mjs` reads `axe.min.js` from `node_modules`); never bundled into the shipped frontend. MPL obligations would only apply if modified axe files were distributed. |
| jasmine-core | 5.6.0 | MIT | Yes | Test-only. |
| karma | 6.4.4 | MIT | Yes | Test-only. |
| karma-chrome-launcher | 3.2.0 | MIT | Yes | Test-only. |
| karma-coverage | 2.2.1 | MIT | Yes | Test-only. |
| karma-jasmine | 5.1.0 | MIT | Yes | Test-only. |
| karma-jasmine-html-reporter | 2.1.0 | MIT | Yes | Test-only. |
| playwright-core | 1.59.1 | Apache-2.0 | Yes (dev-only) | Drives the accessibility audit browser (`a11y/audit.mjs`); not shipped. |
| prettier | 3.10.2 | MIT | Yes | Formatting check only. |

Frontend total: 18× MIT, 3× Apache-2.0, 1× MPL-2.0 (22 packages).

**Grand total (direct deps):** 33× MIT, 3× Apache-2.0, 1× BSD-2-Clause, 1× BSD-3-Clause, 1× MPL-2.0 = **39 packages**, all verified against the lockfiles on 2026-12-13.

## Indirect dependencies

The packages that our dependencies install, counted from both `package-lock.json` files on 2026-12-13 (direct dependencies included):

| | Packages | Licenses |
| :--- | :--- | :--- |
| Backend, production | 130 | 118 MIT, 5 ISC, 3 Apache-2.0, 3 BSD-3-Clause, 1 BSD-2-Clause |
| Frontend, production | 19 | 16 MIT, 2 Apache-2.0, 1 0BSD |
| Development tools only | 1,150 | MIT, ISC, BSD, Apache-2.0, BlueOak-1.0.0, and a few others: CC0-1.0, CC-BY-3.0, CC-BY-4.0, Python-2.0, MPL-2.0 |

✅ Every package that reaches production is permissive and compatible with MIT. The development tools are not distributed.

## Outside npm

| What | Where | License | Effect on our code |
| :--- | :--- | :--- | :--- |
| FFmpeg (Debian package) | Docker images of the backend and of the demo | GPL-2.0-or-later (built with `--enable-gpl`) | None: the backend starts it as a separate program. Whoever distributes the image must also give access to the source code of FFmpeg, which Debian publishes. |
| Node.js, nginx, PostgreSQL | Docker images | MIT, BSD-2-Clause, PostgreSQL License | None: separate programs, permissive licenses |
| Big Buck Bunny, Caminandes 2: Gran Dillama | Videos of the demo stream, downloaded by `demo-publisher/Dockerfile` | Creative Commons Attribution, (c) Blender Foundation | We must credit the authors: `publish.sh` puts the credits in the description of the stream |

## Why these are MIT-compatible

* **MIT / BSD-2-Clause / BSD-3-Clause:** permissive, attribution-only. Can be included, modified and sublicensed within an MIT distribution provided copyright notices are preserved (and, for BSD-3-Clause, without using contributor names for endorsement).
* **Apache-2.0:** permissive with patent grant. Compatible with MIT for inclusion/distribution. Requirements: preserve copyright, license text, NOTICE (if any); state significant changes. No copyleft effect on the rest of this project.
* **MPL-2.0 (dev-only here):** weak, file-level copyleft. It can be combined with MIT code, and since `axe-core` files are neither modified nor distributed with the application, no MPL obligation reaches the shipped product. If a modified copy of axe were ever distributed, that copy would have to stay MPL-2.0 with source available.
* **No strong copyleft** (`GPL/AGPL`) in the npm packages, so no obligation to relicense this project.

## Actions / recommendations

1. **Nothing blocking.** You may distribute backend (incl. Docker) and frontend `dist/` under MIT.
2. **Notices are shipped.** The backend image keeps the license file of each package in `node_modules`. The website serves the licenses of the libraries it contains at `/3rdpartylicenses.txt`, a file that Angular writes at each build.
3. **`node_modules` sync:** `axe-core` and `playwright-core` are in `fov-angular/package-lock.json` but were not installed locally at audit time. Run `npm ci` in `fov-angular/` (and `backend/`) to freeze the audited versions locally.
4. **Check again when a dependency is added:** run `npx license-checker --summary` in both `backend/` and `fov-angular/` after `npm ci`.

## Reproduce

```bash
# backend
cd backend
node -e "for (const p of ['bcryptjs','cors','dotenv','express','express-rate-limit','helmet','jsonwebtoken','node-fetch','pg','socket.io','swagger-ui-express','@jest/globals','eslint','jest','jest-mock-extended','nodemon','supertest']) { try { const j=require('./node_modules/'+p+'/package.json'); console.log(p+'|'+j.version+'|'+(j.license||JSON.stringify(j.licenses))) } catch(e){ console.log(p+'|NOT INSTALLED') } }"

# frontend
cd ../fov-angular
node -e "for (const p of ['@angular/common','@angular/compiler','@angular/core','@angular/forms','@angular/platform-browser','@angular/router','hls.js','rxjs','socket.io-client','zone.js','@angular/build','@angular/cli','@types/jasmine','axe-core','jasmine-core','karma','karma-chrome-launcher','karma-coverage','karma-jasmine','karma-jasmine-html-reporter','playwright-core','prettier']) { try { const j=require('./node_modules/'+p+'/package.json'); console.log(p+'|'+j.version+'|'+(j.license||JSON.stringify(j.licenses))) } catch(e){ console.log(p+'|NOT INSTALLED') } }"
```
