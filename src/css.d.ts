// Ambient module declaration for CSS side-effect imports — this package's real
// one is `import 'reactflow/dist/style.css'` in
// src/dashboard/components/nexus-dashboard.tsx (React Flow v11 needs its
// stylesheet, and the dashboard imports it so consumers need no setup).
// Mirrors the repo-wide precedent library/workflow/css.d.ts, and is why
// `types` in tsconfig.json does not need `vite/client` for CSS.
declare module '*.css' {}
