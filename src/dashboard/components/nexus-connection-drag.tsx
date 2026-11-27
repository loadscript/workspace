/**
 * NexusConnectionDragContext — snapshot of an IN-FLIGHT wire drag.
 *
 * ONLY the React half lives here: the drag SHAPE (`NexusConnectionDrag`) is
 * engine-owned (`@presource/workspace`) because which END a wire drag started
 * on and what type the dragged value carries are graph semantics; the context
 * that broadcasts it across the canvas is a renderer concern.
 *
 * WHY THE CONTEXT EXISTS (unchanged from the original design):
 * React Flow v11 (reactflow@11.11.4) adds NO canvas-wide "connecting" marker.
 * During a drag its own marking is local and sparse: the handle UNDER THE
 * POINTER is tagged imperatively (`connecting` / `react-flow__handle-connecting`
 * plus `valid` / `invalid`, @reactflow/core/dist/esm/index.js:1028-1030), while
 * the dragged-from handle only gets the `connectionindicator` affordance
 * (index.js:1157-1159) — reactflow's own css carries no `connecting*` rules at
 * all. Nothing on the canvas ever lists WHICH handles across the whole graph
 * could accept this wire.
 * To show "all possible connections" (type-compatible handles across the whole
 * canvas) the dashboard records the drag start (`onConnectStart` payload plus
 * the dragged VALUE's resolved `type`) into this context and clears it on
 * `onConnectEnd`; every mounted `NexusFlowNode` consumes it and restyles its
 * handles accordingly (compatible → highlighted, incompatible → hidden).
 *
 * The context lives in its own module so `nexus-dashboard.tsx` (provider) and
 * `nexus-flow-node.tsx` (consumer) import it without a circular dependency.
 */
import React from 'react';
import type { NexusConnectionDrag } from '@presource/workspace';

/** The drag context. `null` = no drag in progress. */
export const NexusConnectionDragContext = React.createContext<NexusConnectionDrag | null>(null);

/** Reads the in-flight wire drag (null when the pointer is not dragging a wire). */
export const useNexusConnectionDrag = (): NexusConnectionDrag | null => React.useContext(NexusConnectionDragContext);
