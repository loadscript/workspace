import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Vite config for @loadscript/workspace — DEV SERVER ONLY.
// `yarn dev` (package.json "dev": "vite") serves index.html → src/main.tsx
// with fast refresh; the react plugin is what makes that work. No other script
// runs the `vite` CLI itself — `vitest` (tests) and `vite-node` (scripts) drive
// Vite's pipeline through their own binaries.
//
// WHY THERE IS NO `build` SCRIPT AND NO `build.lib` SECTION:
// @loadscript/workspace is a LIBRARY package, and libraries ship TypeScript
// source, never a bundle (root AGENTS.md "Runtime / runner policy" (c)).
// `main`/`module`/`types` and every `exports` condition name ./src/index.ts and
// `files` carries only src/, so `import '@loadscript/workspace'` resolves to
// the .ts/.tsx source in node_modules and the CONSUMING app compiles/rolls it
// up itself. There is no dist/, no .mjs/.cjs, and no declaration emit. A
// `vite build` here would produce output nothing in the repo consumes, and
// emitting it would put a build artifact in front of the source entry points.
// Reference shape: packages/presource/core/package.json (library, no build
// script at all) and packages/underload/harness/package.json (all conditions →
// src/*.ts).
//
// WHY `base: './'` + NO fixed host: the dev mount is a demo harness for the
// dashboard, so relative assets keep it servable from any path. Port 4600 is
// pinned so `yarn dev` never collides with the sibling @loadscript/chat dev
// server (packages/loadscript/chat/vite.config.ts:42 uses 4500).
export default defineConfig({
    plugins: [react()],
    base: './',
    server: {
        port: 4600,
    },
});
