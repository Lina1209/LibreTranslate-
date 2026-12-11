# LibreTranslate — release readiness

This checklist is the working release gate for the user-facing translator. The production engine remains a separate Render service; the browser application must be deployed and connected to it before the product is called live.

## Safety boundaries
- Work only on `work/complete-translator-site` until reviewed.
- Do not change production engine settings or secrets during frontend work.
- Do not claim support for a language pair unless the live engine reports it and a real translation succeeds.
- Keep original uploads unchanged; translated outputs are separate files.

## Verified repository facts at kickoff
- A React/Vite client exists in `src/`, with `package.json` scripts for typecheck, lint, tests and build.
- A client archive is present at repository root; inspect it before importing or replacing anything.
- Render engine: `https://libretranslate-engine-lina.onrender.com`.
- The current engine deployment was configured for English↔Russian only; language availability must be queried live.
- The engine Dockerfile intentionally disables the upstream web UI; opening the engine root is not the user-facing site.

## Release gates
- [ ] Inspect current route tree and client archive; identify the actual home/translator route.
- [ ] Verify API base URL, proxy route and production environment configuration.
- [ ] Confirm GitHub Pages/Cloudflare Pages build and deployment target; verify published URL returns the app rather than an API 404.
- [ ] Test live `/languages` and `/translate` requests from the deployed client.
- [ ] Verify language-pair availability, auto-detection, errors, loading states, retry and copy/download controls.
- [ ] Test document workflows individually: PDF, DOCX, XLSX, PPTX, ODT/ODS/ODP, EPUB, HTML, TXT, MD, CSV, JSON, SRT and VTT. Mark only proven formats as supported.
- [ ] Compare input/output structure and visual layout for every format; do not promise identical layout without evidence.
- [ ] Check mobile layout, accessibility, empty states and long text.
- [ ] Run `npm ci`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`.
- [ ] Publish only after checks pass; then smoke-test the exact public URL.

## Brand
Use the existing restrained blue/cyan and pineapple-gold identity. Preserve the pineapple mascot and current brand assets; avoid redesigning unrelated product logic.
