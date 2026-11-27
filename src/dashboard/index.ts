/**
 * Dashboard area — the React flow-canvas UI of this package.
 *
 * Barrel for everything the workspace UI exposes: the `NexusDashboard` canvas,
 * the custom `NexusFlowNode` card, the two React context + hook pairs the
 * canvas and its cards talk through, and the card geometry module the suites
 * assert against.
 *
 * Engine symbols (`nexusTree`, the `nexusFlow*` surgery, the `Nexus*` data
 * types, `NexusCanvasBridge`/`NexusConnectionDrag`/`NEXUS_CANVAS_BRIDGE_DEFAULT`)
 * are NOT re-exported from here: they belong to `@presource/workspace`, the
 * engine this UI renders on top of, and consumers import them from that
 * package directly. That keeps the dependency direction one-way (UI → engine)
 * and stops the UI from looking like the owner of the data model.
 */
export * from './components/nexus-dashboard';
export * from './components/nexus-flow-node';
export * from './components/flow-node-geometry';
export * from './components/nexus-connection-drag';
export * from './components/nexus-canvas-bridge';
