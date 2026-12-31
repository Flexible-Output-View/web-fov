# FOV Frontend

The website of [fovapp.live](https://fovapp.live), built with Angular 20. It shows the live streams, and plays every video and audio track of a stream with a layout chosen by the viewer.

## Start

Needs Node.js 22 and a [running backend](../DOCUMENTS/DEVELOPMENT.md#run-the-website-without-docker).

```bash
npm ci
sed 's|API_URL_HERE|http://localhost:4000/api|' src/environments/environment.example.ts > src/environments/environment.ts
npm start     # http://localhost:4200
```

Git ignores `environment.ts`. Without it, the build stops with `Could not resolve ".../environments/environment"`.

## Commands

| Command | Purpose |
| :--- | :--- |
| `npm start` | Start, and reload when a file changes |
| `npm run build` | Build for production, in `dist/fov-angular/browser` |
| `npm test` | Tests (needs Chrome) |
| `npx ng test --watch=false --code-coverage` | Tests once, with the coverage report |
| `npm run test:a11y` | Accessibility check of every page (needs Chrome) |
| `npm run format` | Format the code with Prettier. CI checks it |

## Folders

| Folder | Content |
| :--- | :--- |
| `src/app/pages/` | One folder per page |
| `src/app/components/` | Shared parts: player, chat, navigation bar, stream cards |
| `src/app/services/` | Calls to the API, login, chat, viewer count |
| `src/app/guards/`, `src/app/interceptors/` | Pages that need a login, login token added to the requests |
| `src/app/accessibility/` | Accessibility tests |
| `a11y/` | Accessibility check run by CI |

Documentation: [Frontend Documentation](https://flexible-output-view.github.io/documentation-fov/docs-web/docs-frontend/index.html).
