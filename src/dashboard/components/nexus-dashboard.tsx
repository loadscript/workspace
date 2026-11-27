/**
 * NexusDashboard — Proof of Concept: visualise a nexus tree with React Flow.
 *
 * Takes a nexus tree (live instance or raw node map), converts it through the
 * pure `nexusFlowAdapter` and renders the graph: one `NexusFlowNode` per tree
 * node, one edge per linked value.
 *
 * CONTROLLED FLOW (React Flow v11): nodes/edges are held in component state
 * via `useNodesState`/`useEdgesState` and change events flow back through
 * `onNodesChange`/`onEdgesChange` — without this wiring, dragging a node
 * emits position changes nothing applies, so React Flow snaps the node back
 * (the "cannot drag" symptom). Two change kinds are additionally persisted
 * into the tree itself, so both survive `json()` save/load:
 * - 'position' drags  → `node.meta.pos`  via `nexusFlowPersistPosition`,
 * - 'dimensions' (`NodeResizer`, `updateStyle: true` — @reactflow/node-
 *    resizer/dist/esm/index.mjs:134) → `node.meta.size` via `nexusFlowPersistSize`.
 *
 * CONNECTION DRAG STATE: during a wire drag React Flow v11 tags only the handle
 * under the pointer (`connecting`/`valid`) — never the compatible handles canvas-wide.
 * `onConnectStart` records the drag (node, handle end, the dragged value's
 * `type`) into `NexusConnectionDragContext`, `onConnectEnd` clears it — every
 * `NexusFlowNode` consumes the snapshot to list all TYPE-COMPATIBLE handles
 * on the canvas (`nexusFlowTypesCompatible`: typed↔typed must match exactly,
 * untyped — an undeclared type, i.e. the 'any' wildcard — and 'eval'/'any'
 * ends connect to anything). The same
 * rule backs `isValidConnection`, so the drop and the highlight never
 * disagree — and it ALSO binds the TREE write: `nexusFlowConnect`
 * (@presource/workspace) runs the identical gate and refuses a mismatched
 * link outright (no mutation), while `onConnect` skips the canvas edge for a
 * refused write, so canvas and tree can never show a wire the data model
 * rejected. The rule ALSO arbitrates the type badge's retarget: changing a
 * linked row's type NEVER propagates into the linked source node; the row's
 * own link BREAKS when it becomes incompatible (see `retypeValue` below,
 * the bridge action sweeping the tree for consumer wires the retype killed).
 *
 * GRAB-EXISTING-WIRE (relink / unlink): React Flow starts an ordinary
 * connection drag from ANY handle — including a target (input) handle that
 * already carries a wire. `onConnectStart` detects exactly that press on a
 * CONNECTED scalar input and ARMS the grab: the attached edge is recorded
 * (`grabbedWireRef`) and faded on the canvas (`grabbedEdgeId` → `viewEdges`),
 * so the wire reads as "held" while the connection line follows the pointer.
 * The drop then resolves three ways:
 * - Onto a valid SOURCE handle → React Flow fires `onConnect`, whose
 *   single-link replace (`nexusFlowConnect` + the edge filter) moves the
 *   wire. `onConnect` fires BEFORE `onConnectEnd` on the same pointerup
 *   (@reactflow/core handlePointerDown::onPointerUp, dist/esm/index.js), so
 *   the re-aim also DISARMS the unlink (`didConnectRef`).
 * - Onto ANY connection handle that cannot accept (same handle re-press,
 *   incompatible kind/type) → the wire is KEPT (`event.target.closest(
 *   '.react-flow__handle')`) — only a release outside handles unlinks.
 *   This also protects the bare CLICK (press+release over the same handle).
 * - Anywhere else (pane, node body, header → outside every handle) → the
 *   link is UNLINKED: `nexusFlowDisconnect` (source-qualified, matching
 *   `onEdgesChange`'s removal path) + canvas edge pruning + bridge refresh.
 * MULTI-INPUT (`[]` collector) inputs never arm the gesture: many wires share
 * one handle, so "the existing one" would be ambiguous — a collector's handle
 * keeps its wire-ADD semantics (dropping outside changes nothing).
 *
 * CLIPBOARD (Ctrl/Cmd+C / Ctrl/Cmd+V): selected flow nodes (`.selected`,
 * driven by `useNodesState`'s built-in 'select' changes) serialize through
 * the pure `nexusClipboardCopy` into the OS clipboard as a NexusNodeMap JSON
 * string; pasting runs `nexusClipboardPaste`, which re-ids every node
 * (collision-free remapping of links AND `type` ancestry) and shifts
 * `meta.pos` by an ever-growing offset so repeated pastes cascade instead of
 * stacking. The canvas state then APPENDS adapted copies of just the new
 * nodes/edges (no full re-seed: untouched nodes keep their in-flight flow
 * state) and selects the pasted set. Editable surfaces (INPUT/TEXTAREA/
 * contentEditable — the inline value editor) are excluded from the shortcut
 * so text copy/paste inside a card keeps its browser-native behavior.
 *
 * React Flow v11 requires its stylesheet import (`reactflow/dist/style.css`)
 * — pulled in here so consumers need no extra setup. The bundled stylesheet
 * ALSO carries the `.react-flow__resize-control` rules (`NodeResizer`'s css
 * ships inside reactflow's main css since v11.8).
 *
 * PACKAGE SPLIT (this file came from the deprecated `@presource/nexus`): the
 * dashboard is the UI half of that package, so it now lives in
 * `@loadscript/workspace` and treats `@presource/workspace` as the engine
 * underneath it — every tree/flow/clipboard symbol is imported, none is
 * redefined here. The engine returns NEUTRAL flow shapes; `adaptFlow` below is
 * the single reactflow boundary. Orchestration that needs canvas state (node/
 * edge pruning, the bridge provider, the keyboard clipboard wiring) stays here,
 * because that state is React's, not the data model's.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactFlow, {
    Background,
    Controls,
    useEdgesState,
    useNodesState,
    type Connection,
    type Edge,
    type EdgeChange,
    type Node,
    type NodeChange,
    type NodeTypes,
    type OnConnectStartParams,
} from 'reactflow';
// React Flow v11 requires its stylesheet — pulled in HERE so consumers of
// `NexusDashboard` need no extra setup (it also carries the
// `.react-flow__resize-control` rules `NodeResizer` needs). This side-effect
// import is why this package's package.json does NOT declare
// `"sideEffects": false`: that flag would let a bundler drop the sheet,
// because the import lives inside a `.tsx` module (a `["*.css"]` allow-list
// would not help either).
import 'reactflow/dist/style.css';
import { styledComponent } from '@presource/react';
// isFunction duck-types the live-tree (`.remove`) vs raw-map input shapes
// for the deleteNode write-back.
import { isFunction } from '@presource/core';
// ── Engine: `@presource/workspace` (this package is the UI on top of it) ────
// Everything the canvas reads or writes about the GRAPH lives there: the tree
// input shapes, the pure tree→flow adapter and its neutral flow shapes, the ONE
// edge-id format (`nexusFlowEdgeId`), the shared live-tree/raw-map node lookup
// (`nexusNodeResolver`), the connect/disconnect/retype/remove/resize
// write-backs, the clipboard serialize/paste helpers, and the renderer contract
// types (`NexusCanvasBridge`, `NexusConnectionDrag`). The dashboard keeps only
// React/canvas state here.
import {
    NEXUS_CLIPBOARD_DEFAULT_OFFSET,
    NEXUS_FLOW_NODE_DEFAULT_WIDTH,
    NEXUS_FLOW_NODE_TYPE,
    NEXUS_FLOW_SOURCE_HANDLE_PREFIX,
    nexusClipboardCopy,
    nexusClipboardPaste,
    nexusFlowAdapter,
    nexusFlowBreakIncompatibleLinks,
    nexusFlowConnect,
    nexusFlowDisconnect,
    nexusFlowEdgeId,
    nexusFlowEnsureHeight,
    nexusFlowPersistPosition,
    nexusFlowPersistSize,
    nexusFlowRemoveValue,
    nexusFlowTypesCompatible,
    nexusFlowWireType,
    nexusNodeResolver,
    type NexusCanvasBridge,
    type NexusConnectionDrag,
    type NexusFlowInput,
    type NexusFlowNodeData,
    type NexusNodeMap,
    type NexusTreeInstance,
    type NexusValueType,
} from '@presource/workspace';
// The two context PROVIDERS are UI-owned (they live next to the components
// that consume them); their value types come from the engine above.
import { NexusConnectionDragContext } from './nexus-connection-drag';
import { NexusCanvasBridgeContext } from './nexus-canvas-bridge';
import { NexusFlowNode } from './nexus-flow-node';

// nodeTypes is hoisted to module scope: reactflow logs a performance warning
// when the map's identity changes between renders.
const nodeTypes: NodeTypes = { [NEXUS_FLOW_NODE_TYPE]: NexusFlowNode };

// ── React Flow boundary (the ONLY place engine shapes meet reactflow) ───────
// `@presource/workspace` deliberately emits NEUTRAL flow shapes
// (`NexusFlowNodeShape` / `NexusFlowEdgeShape`) so the engine needs no
// reactflow dependency at all. Those shapes are STRUCTURALLY assignable to
// reactflow's `Node<T>` / `Edge` in BOTH directions — reactflow 11.11.4 declares
// `Node<T = any, U = string | undefined>` with `T` UNCONSTRAINED
// (@reactflow/core/dist/esm/types/nodes.d.ts:4), so `useNodesState(initial.nodes)`
// infers `T = NexusFlowNodeData` straight from `data` — no cast, no explicit
// generic. `NexusFlowStyle` is `{ width|height?: number | string }`, exactly the
// pair `CSSProperties` declares, and every other engine field lines up
// (`id`/`type`/`position`/`data`, `id`/`source`/`target`/`sourceHandle`/
// `targetHandle`), so nothing is copied or re-shaped and there is no runtime work.
// The explicit return type below IS the guard, with no `as unknown as` to hide
// behind: ENGINE-side drift fails to COMPILE here — rename `position`, narrow
// `NexusFlowStyle`, or change the `data` payload and this line stops compiling
// (probe-verified: an engine shape without `position` reports
// "TS2322 ... Property 'position' is missing in type ... Node<NexusFlowNodeData>").
// What the contract does NOT declare stays renderer-only: the adapter never
// emits reactflow extras (`markerEnd`/`label`/`sourcePosition`), so a wire
// seeded by the adapter and a wire drawn by `onConnect` are the same shape.
// Confining the seam to one function also keeps reactflow's types out of the
// engine.
const adaptFlow = (input: NexusFlowInput): { nodes: Array<Node<NexusFlowNodeData>>; edges: Array<Edge> } =>
    nexusFlowAdapter(input);

// Full-bleed canvas host — the parent decides the actual dimensions.
const Shell = styledComponent('div', {
    width: '100%',
    height: '100%',
    background: '#14141c',
});

export type NexusDashboardProps = {
    tree: NexusFlowInput;
};

export const NexusDashboard = ({ tree }: NexusDashboardProps) => {
    // Adapter runs when the `tree` REFERENCE changes — mutations through a
    // live tree instance (tree.add/remove) keep the same reference, so callers
    // must swap the reference to re-seed the canvas (PoC limitation). `adaptFlow`
    // is the single engine→reactflow boundary (see its comment above): the
    // engine's neutral shapes are assignable to reactflow's, so it only runs the
    // adapter and states the reactflow types the canvas state holds.
    const initial = useMemo(() => adaptFlow(tree), [tree]);

    // Controlled node/edge state — React Flow v11's useNodesState bundle is
    // (state, setState, onChange-applier). The edge applier is renamed to
    // `applyEdgeChanges` because this file WRAPS it in a custom
    // `onEdgesChange` (below) — shadowing the same identifier would recurse.
    const [nodes, setNodes, applyNodeChanges] = useNodesState(initial.nodes);
    const [edges, setEdges, applyEdgeChanges] = useEdgesState(initial.edges);

    // In-flight wire drag snapshot (null when idle) — see the module docstring's
    // CONNECTION DRAG STATE section.
    const [connectionDrag, setConnectionDrag] = useState<NexusConnectionDrag | null>(null);

    // ── GRAB-EXISTING-WIRE state (see the module docstring) ───────────────
    // `grabbedWireRef` records the wire pressed at drag start (null = no grab
    // armed); a ref because the armed snapshot must be readable inside the
    // native-listener `onConnectEnd` fired by React Flow's document-level
    // pointerup. `didConnectRef` is the ordering guard: React Flow calls
    // `onConnect` BEFORE `onConnectEnd` on the same pointerup, so a
    // successful re-aim disarms the unlink. `grabbedEdgeId` is STATE (it
    // drives the held wire's fade-through in `viewEdges`).
    const grabbedWireRef = useRef<{
        edgeId: string;
        target: string;
        targetKey: string;
        source?: string;
        sourceKey?: string;
    } | null>(null);
    const didConnectRef = useRef(false);
    const [grabbedEdgeId, setGrabbedEdgeId] = useState<string | null>(null);

    // ── Canvas bridge (see ./nexus-canvas-bridge.ts) ──────────────────────
    // `bridgeVersion` rides the provider VALUE: every bump changes its
    // identity → every consuming `NexusFlowNode` re-renders → every card
    // re-reads its LIVE tree entry references. That is the instant-refresh
    // channel for cross-card mutations (a linked-row commit lands on the
    // SOURCE node's entry, displayed only by the source's own card).
    const [bridgeVersion, setBridgeVersion] = useState(0);
    const refreshBridge = useCallback(() => setBridgeVersion((v) => v + 1), []);

    // `#id` menu → Delete (dashboard-owned: only this level holds the flow
    // state). Write-back hits the tree (live instance OR raw map), then the
    // node + every edge touching it are pruned from canvas state, then the
    // bridge bump repaints any card whose link resolution just dangled.
    // The shape check stays UI-local and written OUT LOUD: `nexusNodeResolver`
    // (the engine's own live-tree/raw-map duck-type, ./node.ts in
    // @presource/workspace) is READ-only — it has no `remove`/`delete` leg, so
    // a write has to name the two shapes itself. Every READ in this file goes
    // through the resolver instead (see `retypeValue`).
    const deleteNode = useCallback(
        (id: string) => {
            if (isFunction((tree as NexusTreeInstance).remove)) {
                (tree as NexusTreeInstance).remove(id);
            } else {
                delete (tree as NexusNodeMap)[id];
            }
            setNodes((current) => current.filter((node) => node.id !== id));
            setEdges((current) => current.filter((edge) => edge.source !== id && edge.target !== id));
            refreshBridge();
        },
        [tree, setNodes, setEdges, refreshBridge],
    );

    // Drag-out-of-card value removal (dashboard half): the tree surgery
    // (delete the own entry + unplug inbound wires) is `nexusFlowRemoveValue`;
    // the canvas half prunes every edge anchored at the dead key's handles
    // (inbound target-handle AND outbound source-handle), then the bridge
    // bump repaints every card whose resolution view changed.
    const removeValue = useCallback(
        (id: string, key: string) => {
            nexusFlowRemoveValue(tree, id, key);
            const outbound = `${NEXUS_FLOW_SOURCE_HANDLE_PREFIX}${key}`;
            setEdges((current) =>
                current.filter(
                    (edge) =>
                        !(edge.target === id && edge.targetHandle === key) &&
                        !(edge.source === id && edge.sourceHandle === outbound),
                ),
            );
            refreshBridge();
        },
        [tree, setEdges, refreshBridge],
    );

    // VALUE TYPE CHANGE (dashboard half — the badge dropdown's retarget): the
    // card already wrote its OWN entry locally (never propagating into the
    // linked source) and broke its own link when the wire's payload type no
    // longer matched the new type. This level sweeps the tree for CONSUMER
    // wires the retype just invalidated (`nexusFlowBreakIncompatibleLinks`:
    // typed consumers ↔ the new source type, untyped (≡ 'any') / 'any' /
    // 'eval' ends keep their
    // wires), then prunes the dead canvas edges: each broken consumer wire
    // (source end is always the changed value) AND the changed row's own
    // inbound edge when its link is gone (a never-linked row has no such
    // edge, so the same filter harmlessly no-ops there). The bridge bump
    // repaints every card whose link resolution just rewired/dangled.
    const retypeValue = useCallback(
        (id: string, key: string, next: NexusValueType) => {
            const broken = nexusFlowBreakIncompatibleLinks(tree, id, key, next);
            const outbound = `${NEXUS_FLOW_SOURCE_HANDLE_PREFIX}${key}`;
            // Read the retargeted entry BEFORE the edge prune: its null/void
            // state decides the row's own inbound edge. The lookup is the
            // engine's own `nexusNodeResolver` (the live-tree `.get` / raw-map
            // key duck-type, ./node.ts in @presource/workspace) — the UI does
            // not re-implement that check for reads.
            const node = nexusNodeResolver(tree)(id);
            const entry = node?.values[key];
            setEdges((current) =>
                current.filter((edge) => {
                    // The changed row's own inbound edge dies with its link
                    // (scalar entries only — a collector shares its handle
                    // between list wires the sweep itself kept/pruned).
                    if (
                        entry &&
                        entry.link === null &&
                        !Array.isArray(entry.links) &&
                        edge.target === id &&
                        edge.targetHandle === key
                    ) {
                        return false;
                    }
                    // Broken consumer wires: source is always the changed value.
                    if (edge.source === id && edge.sourceHandle === outbound) {
                        return !broken.some((wire) => `${wire.target}` === edge.target && wire.targetKey === edge.targetHandle);
                    }
                    return true;
                }),
            );
            refreshBridge();
        },
        [tree, setEdges, refreshBridge],
    );

    // Grow-on-demand after a card appends a value row (dashboard half): a
    // wrapper whose height was PINNED by an earlier resize does not follow
    // content — the resizer's `minHeight` floor only constrains future
    // gestures — so the new row would sit outside the card boundary.
    // `nexusFlowEnsureHeight` decides (auto-height nodes no-op); a real grow
    // updates the node's style (the one size channel the resizer uses, so the
    // wrapper re-renders taller) and persists `meta.size` exactly like a
    // resizer drag.
    const ensureHeight = useCallback(
        (id: string, minHeight: number) => {
            setNodes((current) =>
                current.map((node) => {
                    if (node.id !== id) return node;
                    const nextStyle = nexusFlowEnsureHeight(node.style, minHeight);
                    if (!nextStyle) return node;
                    const rawWidth = nextStyle.width;
                    const width =
                        typeof rawWidth === 'number' ? rawWidth : rawWidth ? Number.parseFloat(rawWidth) : NEXUS_FLOW_NODE_DEFAULT_WIDTH;
                    nexusFlowPersistSize(tree, id, { width, height: minHeight });
                    return { ...node, style: nextStyle };
                }),
            );
        },
        [tree, setNodes],
    );

    // The bridge provider value — identity changes EXACTLY on commits
    // (version bump) or callback re-creation; memoization keeps idle renders
    // free of cross-card repaint churn.
    const canvasBridge = useMemo<NexusCanvasBridge>(
        () => ({ version: bridgeVersion, refresh: refreshBridge, deleteNode, removeValue, retypeValue, ensureHeight }),
        [bridgeVersion, refreshBridge, deleteNode, removeValue, retypeValue, ensureHeight],
    );

    // Re-seed state whenever the (recomputed) adapter output changes, i.e. a
    // new tree reference — otherwise state would hold the previous graph.
    useEffect(() => {
        setNodes(initial.nodes);
        setEdges(initial.edges);
    }, [initial, setNodes, setEdges]);

    // Wrap the base change applier with tree write-backs:
    // - 'position' changes persist into node.meta.pos (drag write-back);
    // - 'dimensions' changes persist into node.meta.size (resize write-back).
    //   Only dimension changes carrying BOTH numbers are persisted — the
    //   resizer's finalizing `{ resizing: false }` change carries none.
    const onNodesChange = useCallback(
        (changes: Array<NodeChange>) => {
            for (const change of changes) {
                // 'position' changes carry the live drag coordinate; absent
                // `position` means the drag ended outside the pane — skip.
                if (change.type === 'position' && change.position) {
                    nexusFlowPersistPosition(tree, change.id, change.position);
                }
                if (change.type === 'dimensions' && change.dimensions) {
                    nexusFlowPersistSize(tree, change.id, change.dimensions);
                }
            }
            applyNodeChanges(changes);
        },
        [tree, applyNodeChanges],
    );

    // Resolves the type of the value a `connectStart` was fired on.
    // Source-handle ids are `out-`-prefixed (prefix-STRIP only, mirroring
    // onConnect) — target-handle ids are bare value keys. Lookups read the
    // node's EFFECTIVE values (inherited rows are connectible too); a missing
    // node or key resolves to undefined (wildcard — a dangling/untypeable end
    // connects to anything and is never refused at the gates). A SOURCE drag
    // reports the wire's PAYLOAD type (`nexusFlowWireType`: a mirror row is
    // judged by its resolved terminal's declared kind — its own undeclared
    // link-only type would make a chained string wire a wildcard); a TARGET
    // drag is the wire's ACCEPTING end, so its declared type stands.
    const dragContextType = useCallback(
        (params: OnConnectStartParams): NexusValueType | undefined => {
            const { nodeId, handleId, handleType } = params;
            if (!nodeId || !handleId || !handleType) return undefined;
            const key = handleType === 'source' ? handleId.slice(NEXUS_FLOW_SOURCE_HANDLE_PREFIX.length) : handleId;
            const data = nodes.find((n) => n.id === nodeId)?.data;
            if (!data) return undefined;
            const entry = data.effective[key];
            if (!entry) return undefined;
            return handleType === 'source' ? nexusFlowWireType(entry, data.resolve) : entry.type;
        },
        [nodes],
    );

    // Drag lifecycle: record the snapshot on start, clear on end. React Flow
    // fires onConnectEnd even when the drag is dropped on empty pane, so
    // clearing cannot leak a stale highlight.
    //
    // GRAB-EXISTING-WIRE arming (start): a press on a CONNECTED target
    // handle (handleType 'target' — a node input) records the attached edge
    // and fades it; scalar inputs only — a `[]` collector shares its handle
    // between many wires, so no single wire can be "the held one" (the
    // collector keeps its wire-ADD drag semantics).
    const onConnectStart = useCallback(
        (_event: React.MouseEvent | React.TouchEvent, params: OnConnectStartParams) => {
            if (!params.nodeId || !params.handleType) return;
            setConnectionDrag({ fromNodeId: params.nodeId, fromHandleType: params.handleType, valueType: dragContextType(params) });
            // Fresh gesture — disarm any leftovers before arming this one.
            grabbedWireRef.current = null;
            didConnectRef.current = false;
            setGrabbedEdgeId(null);
            if (params.handleType !== 'target' || !params.handleId) return;
            // Collector inputs (`[]` array value) are excluded: ambiguous wire ownership.
            const entry = nodes.find((node) => node.id === params.nodeId)?.data.effective[params.handleId];
            if (!entry || Array.isArray(entry.value)) return;
            const attached = edges.find((edge) => edge.target === params.nodeId && edge.targetHandle === params.handleId);
            if (!attached) return;
            grabbedWireRef.current = {
                edgeId: attached.id,
                target: params.nodeId,
                targetKey: params.handleId,
                source: attached.source,
                sourceKey: attached.sourceHandle
                    ? attached.sourceHandle.slice(NEXUS_FLOW_SOURCE_HANDLE_PREFIX.length)
                    : undefined,
            };
            setGrabbedEdgeId(attached.id);
        },
        [dragContextType, edges, nodes],
    );

    // Drag end (React Flow's document-level pointerup — ALWAYS fires, even on
    // empty pane). The grabbed wire unlinks ONLY when the pointer came to
    // rest outside every connection handle AND the gesture did not already
    // fire `onConnect` (which means the wire was re-aimed onto a valid
    // source handle — React Flow guarantees that ordering on the same
    // pointerup). Releasing ON any handle (even an incompatible one — or the
    // same handle after a bare click) keeps the wire.
    const onConnectEnd = useCallback(
        (event: MouseEvent | TouchEvent) => {
            setConnectionDrag(null);
            setGrabbedEdgeId(null);
            const grabbed = grabbedWireRef.current;
            grabbedWireRef.current = null;
            if (!grabbed || didConnectRef.current) return;
            // `event.target` is the element under the pointer at release (the
            // connection line SVG is pointer-events:none, so it never masks
            // the pane/node/handle beneath it — dist/style.css).
            const target = event.target as HTMLElement | null;
            if (target && typeof target.closest === 'function' && target.closest('.react-flow__handle')) return;
            nexusFlowDisconnect(tree, grabbed);
            setEdges((current) => current.filter((edge) => edge.id !== grabbed.edgeId));
            // Cross-card repaint: sibling cards resolve the removed wire's
            // payload (linked previews fall back to local values).
            refreshBridge();
        },
        [tree, setEdges, refreshBridge],
    );

    // Drop-time gate applying the SAME compatibility rule the drag highlight
    // shows (`nexusFlowTypesCompatible`), so a wire can never land on a handle
    // the highlight pass hid. The dragged value's live lookup cannot be reused
    // here (`connectionDrag` holds only the start end) — both ends resolve
    // straight from the connection: the source handle is `out-`-prefixed, the
    // target handle is the bare key. The SOURCE end is the wire's PAYLOAD type
    // (`nexusFlowWireType` — a mirror/relay row judged by its resolved
    // terminal's declared kind, never its own undeclared link-only wildcard);
    // the TARGET end is the row's DECLARED acceptance type. `nexusFlowConnect`
    // re-checks the same rule at write time (the data-model backstop), so a
    // drop that ever slipped past this gate still cannot write a mismatched
    // link.
    const isValidConnection = useCallback(
        (connection: Connection): boolean => {
            const { source, target, sourceHandle, targetHandle } = connection;
            if (!source || !target || !sourceHandle || !targetHandle) return false;
            const sourceNode = nodes.find((n) => n.id === source);
            const targetNode = nodes.find((n) => n.id === target);
            if (!sourceNode || !targetNode) return false;
            const sourceType = nexusFlowWireType(
                sourceNode.data.effective[sourceHandle.slice(NEXUS_FLOW_SOURCE_HANDLE_PREFIX.length)],
                sourceNode.data.resolve,
            );
            const targetType = targetNode.data.effective[targetHandle]?.type;
            return nexusFlowTypesCompatible(sourceType, targetType);
        },
        [nodes],
    );

    // Wire drawing: a dropped connection writes a value-to-value link into the
    // tree. Single-link rule (SCALAR entries): an occupied target key's old
    // wire is replaced locally too, mirroring the tree write. MULTI-INPUT
    // (`[]` array entries — `Array.isArray(entry.value)`): wires ACCUMULATE —
    // the existing handle wires survive, only an exact id-twin is dropped
    // (re-drawing the same source wire is a tree-side no-op via the
    // `nexusFlowConnect` dedupe, and React Flow forbids duplicate edge ids).
    // TYPE GATE BACKSTOP: the drop itself was already vouchsafed by
    // `isValidConnection` (same `nexusFlowTypesCompatible` rule), and the tree
    // write re-checks it (`nexusFlowConnect`'s own gate) — if that write is
    // REFUSED (null: type mismatch, or the target node vanished mid-drag),
    // no canvas edge is drawn either, so the canvas can never show a wire the
    // data model didn't accept.
    const onConnect = useCallback(
        (connection: Connection) => {
            const { source, target, sourceHandle, targetHandle } = connection;
            // A connection missing any endpoint piece is a dropped drag — ignore.
            if (!source || !target || sourceHandle == null || targetHandle == null) return;
            // GRAB-EXISTING-WIRE: this drop accepted — the grabbed wire was
            // re-aimed, so the pending unlink in `onConnectEnd` must not fire
            // (React Flow invokes onConnect BEFORE onConnectEnd on the same
            // pointerup — @reactflow/core handlePointerDown::onPointerUp).
            didConnectRef.current = true;
            // Reverse the row source-handle id (`out-` + source value key) back
            // into the value key — prefix-STRIP (slice), never replace, so keys
            // containing 'out-' survive intact.
            const sourceKey = sourceHandle.slice(NEXUS_FLOW_SOURCE_HANDLE_PREFIX.length);
            const written = nexusFlowConnect(tree, { source, sourceKey, target, targetKey: targetHandle });
            // The tree-level type gate refused the wire (a null is also the
            // "target node unknown" shape — equally un-drawable): skip the
            // canvas mutation entirely, keeping edges and links in lockstep.
            if (written === null) return;
            // Array-typed targets collect; scalars keep the single-link rule.
            const targetEntry = nodes.find((node) => node.id === target)?.data.effective[targetHandle];
            const multi = !!targetEntry && Array.isArray(targetEntry.value);
            // ONE definition of the id format: `nexusFlowEdgeId`
            // (@presource/workspace) is the helper the ADAPTER mints its edge
            // ids with, so the `edge.id !== id` replace-dedupe below can never
            // miss the wire it is meant to drop (a UI-side copy of the format
            // drifting from the engine's would draw a duplicate wire for a link
            // the tree already replaced).
            const id = nexusFlowEdgeId(source, sourceKey, target, targetHandle);
            // Mirror the adapter's edge shape. Every edge on this canvas is a
            // data edge — no `e:`-prefix discrimination needed.
            setEdges((current) => [
                ...current.filter(
                    (edge) =>
                        edge.id !== id &&
                        (multi || !(edge.target === target && edge.targetHandle === targetHandle)),
                ),
                { id, source, sourceHandle, target, targetHandle },
            ]);
        },
        // `nodes` feeds the multi-input classification of the target entry.
        [tree, setEdges, nodes],
    );

    // Wire removal: deleted edges clear their link in the tree. Look the
    // edge up in CURRENT state first (its id alone is an unreliable parser
    // surface for user-defined value keys), then apply the changes. The
    // edge's SOURCE end is forwarded (sourceKey = prefix-stripped
    // sourceHandle) so a multi-input entry drops only the removed wire from
    // its `links` list — and a scalar unlink is ignored when the edge was
    // stale (the tree-side guard requires the source to name the live wire).
    const onEdgesChange = useCallback(
        (changes: Array<EdgeChange>) => {
            for (const change of changes) {
                if (change.type !== 'remove') continue;
                const edge = edges.find((candidate) => candidate.id === change.id);
                if (!edge || edge.target == null || edge.targetHandle == null) continue;
                nexusFlowDisconnect(tree, {
                    target: edge.target,
                    targetKey: edge.targetHandle,
                    source: edge.source ?? undefined,
                    sourceKey: edge.sourceHandle
                        ? edge.sourceHandle.slice(NEXUS_FLOW_SOURCE_HANDLE_PREFIX.length)
                        : undefined,
                });
                // Cross-card repaint: OTHER cards resolve the wire payload
                // through the now-updated entries (linked previews follow).
                refreshBridge();
            }
            applyEdgeChanges(changes);
        },
        [tree, edges, applyEdgeChanges, refreshBridge],
    );

    // ── Clipboard (Ctrl/Cmd+C / Ctrl/Cmd+V) ────────────────────────────────
    //
    // Selection needs NO extra wiring: useNodesState already applies React
    // Flow's 'select' changes, so `nodes` carries live `.selected` flags.

    // Paste generation counter — each successful paste widens the meta.pos
    // offset (24px × generation), so repeated Ctrl+V cascades the duplicates
    // instead of stacking them pixel-perfectly.
    const pasteGeneration = useRef(0);

    // COPY: serialize every selected node into the OS clipboard as a
    // NexusNodeMap JSON string. A null payload (no selected id resolved)
    // leaves the clipboard untouched — an empty Ctrl+C must not wipe it.
    // navigator.clipboard is undefined in non-secure contexts; permission
    // rejections are swallowed (copy is best-effort UX, never an error).
    const copySelection = useCallback(() => {
        const ids = nodes.filter((node) => node.selected).map((node) => node.id);
        if (ids.length === 0) return false;
        const payload = nexusClipboardCopy(tree, ids);
        if (payload === null || !navigator.clipboard?.writeText) return false;
        navigator.clipboard.writeText(payload).catch(() => {});
        return true;
    }, [nodes, tree]);

    // PASTE: read the clipboard, restructure (fresh ids, remapped links/ancestry,
    // offset positions) and insert into the tree, then APPEND the adapted new
    // nodes/edges onto the live flow state — a full re-seed would reset
    // in-flight flow state of untouched nodes for no benefit. The pasted set
    // becomes the new selection (existing nodes deselect, matching standard
    // canvas editor UX). Invalid clipboard content (non-JSON, wrong shape)
    // is a silent no-op.
    const pasteClipboard = useCallback(() => {
        if (!navigator.clipboard?.readText) return;
        navigator.clipboard
            .readText()
            .then((text) => {
                const generation = pasteGeneration.current + 1;
                const inserted = nexusClipboardPaste(tree, text, {
                    offset: {
                        x: NEXUS_CLIPBOARD_DEFAULT_OFFSET.x * generation,
                        y: NEXUS_CLIPBOARD_DEFAULT_OFFSET.y * generation,
                    },
                });
                // null = unusable payload; [] = valid-but-empty — neither
                // consumes the generation nor touches the canvas.
                if (!inserted || inserted.length === 0) return;
                pasteGeneration.current = generation;
                const insertedIds = new Set(inserted.map((node) => `${node.id}`));
                // Re-derive ONLY the new subgraph from the adapter: pasted
                // nodes (meta.pos already offset) plus edges LANDING on them
                // (an edge's target owner holds the link — every wire a paste
                // introduces, internal or external-sourced, targets a pasted
                // node). Existing nodes/edges stay as the canvas knows them.
                // `adaptFlow` is the engine→reactflow boundary (see its comment).
                const flow = adaptFlow(tree);
                setNodes((current) => [
                    ...current.map((node) => (node.selected ? { ...node, selected: false } : node)),
                    ...flow.nodes
                        .filter((node) => insertedIds.has(node.id))
                        .map((node) => ({ ...node, selected: true })),
                ]);
                setEdges((current) => [...current, ...flow.edges.filter((edge) => insertedIds.has(edge.target))]);
            })
            .catch(() => {});
    }, [tree, setNodes, setEdges]);

    // Global key binding. Lives on `window` (not the Shell div) so the canvas
    // needs no tabIndex/focus dance — clicking a node focuses wrapper chrome
    // deep inside React Flow, and key events bubble to window regardless.
    // Editable surfaces opt out: while a value field (contentEditable) or any
    // input/textarea holds focus, Ctrl+C/V stay browser-native text ops.
    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey)) return;
            const target = event.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
            ) {
                return;
            }
            const key = event.key.toLowerCase();
            if (key === 'c') {
                // preventDefault only when a node copy actually fires — with
                // nothing selected, the browser's native copy keeps working.
                if (copySelection()) event.preventDefault();
            } else if (key === 'v') {
                // Paste has no native meaning outside editable surfaces, so
                // suppress unconditionally even when the content is unusable.
                event.preventDefault();
                pasteClipboard();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [copySelection, pasteClipboard]);

    // Held-wire fade: while a grabbed wire is airborne its canvas edge reads
    // as "in the hand" (dimmed) — the connection line following the pointer
    // is the wire's new aim. Full edge objects are re-mapped so React Flow's
    // edge memo sees the style change; `grabbedEdgeId` null passes state
    // through untouched (no per-render allocation while idle).
    const viewEdges = useMemo(
        () =>
            grabbedEdgeId
                ? edges.map((edge) =>
                      edge.id === grabbedEdgeId ? { ...edge, style: { ...edge.style, opacity: 0.25 } } : edge,
                  )
                : edges,
        [edges, grabbedEdgeId],
    );

    return (
        <Shell>
            {/* The drag snapshot AND the canvas bridge must wrap <ReactFlow>
                itself: the custom node components render INSIDE its internal
                providers, so a context placed below would never reach them. */}
            <NexusCanvasBridgeContext.Provider value={canvasBridge}>
                <NexusConnectionDragContext.Provider value={connectionDrag}>
                    <ReactFlow
                        nodes={nodes}
                        edges={viewEdges}
                        nodeTypes={nodeTypes}
                        onNodesChange={onNodesChange}
                        onEdgesChange={onEdgesChange}
                        onConnect={onConnect}
                        onConnectStart={onConnectStart}
                        onConnectEnd={onConnectEnd}
                        isValidConnection={isValidConnection}
                        fitView
                    >
                        <Background gap={16} />
                        <Controls />
                    </ReactFlow>
                </NexusConnectionDragContext.Provider>
            </NexusCanvasBridgeContext.Provider>
        </Shell>
    );
};
