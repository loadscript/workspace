/**
 * NexusCanvasBridgeContext — the dashboard → node-card React channel.
 *
 * ONLY the React half of the canvas bridge lives here. The bridge SURFACE
 * (`NexusCanvasBridge`) and its no-op fallback (`NEXUS_CANVAS_BRIDGE_DEFAULT`)
 * are engine-owned — `@presource/workspace` exports them so a renderer-free
 * consumer can describe the same six actions (`version`, `refresh`,
 * `deleteNode`, `removeValue`, `retypeValue`, `ensureHeight`; see that
 * package's renderer contract). What cannot live in the engine is the context
 * itself: `React.createContext` is a renderer concern.
 *
 * WHY THE CONTEXT EXISTS (unchanged from the original design):
 * the cards mutate the LIVE nexus tree directly (inline value edits, key
 * renames, drag-out removals), but the canvas' own React state — and the
 * OTHER cards' renders — cannot observe those mutations: the flow nodes/edges
 * arrays are adapter-time snapshots and a card's local re-render does not
 * reach its siblings. The provider value carries a monotonic `version`, so
 * `refresh()` changes its identity and re-renders EVERY consuming card — the
 * fix for "a linked edit only repaints the source card on hover" (every card
 * reads live tree entry references per render). `deleteNode`/`removeValue`/
 * `retypeValue`/`ensureHeight` are the dashboard-owned halves of gestures a
 * card cannot complete alone (it does not own the nodes/edges arrays).
 *
 * The DEFAULT value is the engine's no-op bridge, so cards rendered outside a
 * dashboard (unit tests, isolated stories) stay fully functional locally.
 *
 * The module mirrors `./nexus-connection-drag` (separate file so the
 * dashboard/provider and the card/consumer import it without a cycle).
 */
import React from 'react';
// The bridge type AND its no-op default come from the engine: the UI must not
// re-declare either, or the two packages would drift on what a bridge is.
import { NEXUS_CANVAS_BRIDGE_DEFAULT, type NexusCanvasBridge } from '@presource/workspace';

/** The bridge context, seeded with the engine's no-op fallback. */
export const NexusCanvasBridgeContext = React.createContext<NexusCanvasBridge>(NEXUS_CANVAS_BRIDGE_DEFAULT);

/** Reads the dashboard bridge (no-op defaults when the card is unhosted). */
export const useNexusCanvasBridge = (): NexusCanvasBridge => React.useContext(NexusCanvasBridgeContext);
