// Vitest configuration for @loadscript/workspace.
//
// The environment is happy-dom: this package is a React UI package — its suites
// MOUNT `NexusDashboard` and `NexusFlowNode` (React Flow's real pointer
// plumbing included), so the old "pure Node utilities, no DOM" premise is gone
// with the empty-barrel package it described. The matching devDependencies
// (`happy-dom`, `@testing-library/react`, `@types/react*`) are declared in
// package.json, and CI installs them (`npm install`, no explicit happy-dom step).
//
// No `oxc.jsx` runtime pin is needed here (unlike the repo-root and
// @loadscript/chat configs): every `.tsx` file in this package — components,
// tests, stories and the `src/main.tsx` dev mount — does `import React from
// 'react'`, which is exactly what this package's `tsconfig.json` `"jsx":
// "react"` (classic, inherited from the root config) asks for. A root-run
// `yarn vitest run` still works because the repo-root config pins `automatic`,
// a superset that also serves sources that import React.
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
    test: {
        setupFiles: [fileURLToPath(new URL('../../../vitest.setup.ts', import.meta.url))],
        environment: 'happy-dom',
        globals: true,
        // Test discovery is scoped to this package (same as @loadscript/chat), so
        // a run started from the monorepo root cannot pick up sibling suites.
        include: ['src/**/*.{test,spec}.{ts,tsx,js,jsx}'],
        // The dashboard suites drive FULL React Flow pointer gestures through the
        // real @reactflow/core plumbing (mouseDown → move → up, hit-test probes,
        // per-mount canvas render). Each gesture takes hundreds of ms even in
        // isolation (~3s for the 90 + 18 tests). Under a full turbo run every
        // package's tests execute in parallel and saturate the CPU, inflating
        // these ~10x — the grab-existing-wire unlink test alone measured 9.8s,
        // tripping the default 5000ms per-test timeout (nexus-dashboard.test.tsx).
        // Headroom of 20s keeps the suite deterministic under load without
        // masking genuine hangs.
        testTimeout: 20000,
        coverage: {
            provider: 'v8',
            reporter: ['text', 'json', 'html'],
            // The package's sources are `.ts` AND `.tsx` (components, hooks,
            // geometry) — the old `src/**/*.ts` include silently left every
            // React file out of the report.
            include: ['src/**/*.{ts,tsx}'],
            exclude: [
                // Spec files, ambient declarations and barrels carry no
                // behavior worth a coverage line.
                'src/**/*.test.ts',
                'src/**/*.test.tsx',
                'src/**/*.spec.ts',
                'src/**/*.spec.tsx',
                'src/**/*.stories.tsx',
                'src/**/*.d.ts',
                'src/**/index.ts',
                // The `yarn dev` mount: a Vite-only entry, outside the published
                // graph and unreachable from happy-dom suites.
                'src/main.tsx',
            ],
            reportsDirectory: 'coverage',
        },
    },
});
