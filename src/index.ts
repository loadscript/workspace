/**
 * @loadscript/workspace — main barrel export.
 *
 * The package is the loadscript toolchain's WORKSPACE UI: a React flow canvas
 * (`NexusDashboard`) plus its node card, rendering a nexus graph on top of the
 * pure `@presource/workspace` engine. It is the UI half of the deprecated
 * `@presource/nexus`, split so the data model lives in the engine and the
 * renderer lives here.
 *
 * HISTORY (why this file used to be odd): the package was created as an empty
 * shell, so `src/index.ts` was a bare `export {}` whose comment explained that
 * there was nothing to re-export yet. That is no longer true — the dashboard
 * area is a real public surface, and the placeholder rationale is gone with it.
 *
 * Engine symbols are deliberately NOT re-exported: `@presource/workspace` is a
 * direct dependency, so consumers import the tree/flow/clipboard names from the
 * engine itself. Re-exporting them here would advertise the UI as the owner of
 * a data model it only renders.
 */
export * from './dashboard';
