/**
 * NexusFlowNode — the custom React Flow node rendering ONE nexus node.
 *
 * Renders the node header (`name` LEFT + `#id` RIGHT) and one row per value
 * entry (`label + type` clustered LEFT, value preview RIGHT). ONLY VALUES
 * CARRY CONNECTORS: the node shell/header exposes no
 * handle at all — every value row carries BOTH a target handle on the left
 * (handle id = the value key, matching the adapter's edge `targetHandle`)
 * AND a source handle on the right (handle id = `out-` + value key, matching
 * the adapter's `sourceHandle`). Every value is connectible TO and FROM,
 * automatically — the handles are rendered per row with NO per-row position
 * math.
 *
 * SIZE: the card is resizable via `<NodeResizer>` — the adapter seeds the
 * wrapper's size (`node.style`) from `node.meta.size` (see `styleOf` in
 * @presource/workspace) and `Shell` fills the wrapper at 100%/100%, so the
 * resizer's `dimensions`+`updateStyle` changes (NodeResizer passes
 * `updateStyle: true`, @reactflow/node-resizer/dist/esm/index.mjs:134) drive
 * the card's size directly through the wrapper — no local mirror state.
 *
 * MIN-HEIGHT CLAMP: the resizer's `minHeight` is the card's FULL content
 * height, derived per node from its effective row count
 * (`nexusNodeContentHeight`, ./flow-node-geometry.ts). The height budget is
 * exhaustive on purpose:
 * header + rows × row-height + footer + Shell BORDER (2px — the Shell is
 * border-box, so its 1px top/bottom borders eat into the 100% wrapper
 * height) + a 4px breathing padding under the FINAL row (Body's
 * padding-bottom). Without those last two terms the clamp lands flush at
 * the last row's text and the footer visually bites into it. A node can
 * therefore NEVER be resized so small that a value row (or its padding)
 * hides — height resizing is allowed only UPWARD from the content (extra
 * space pools below the last row, above the footer). `NEXUS_NODE_MIN_HEIGHT`
 * (header + footer = 44, also ./flow-node-geometry.ts) remains the absolute
 * frame floor for the identity strips themselves.
 *
 * FOOTER: every node renders a footer bar as the Shell's last child — the
 * card's fixed bottom edge beneath the body rows. Left: the BARE node kind
 * (`type`, no prefix). RIGHT: a hover-only "+" button that APPENDS a fresh
 * value under an auto-generated non-conflicting key (the bare kind is the
 * footer's only other child, so `space-between` pins the "+" at the right).
 * Appending also asks the bridge to
 * GROW the wrapper (`bridge.ensureHeight`): the resizer's `minHeight` floor
 * only constrains FUTURE gestures, so a card that was previously RESIZE-
 * PINNED shorter than its new content would leave the appended row outside
 * the card boundary without the grow (auto-height cards need nothing).
 *
 * LINKED ROWS: a value entry carrying `link` normally does NOT show the raw
 * '← id:key' ref text (only DANGLING/CYCLIC links — nothing to resolve to —
 * keep the ref and stay read-only). By default a linked row MIRRORS the wire:
 * it displays — and inline-edits — the resolved terminal SOURCE value (link
 * CHAINS are followed via `nexusFlowResolveLink`, `data.resolve`), carries
 * the terminal entry's type badge, and commits write into the ORIGINAL source
 * node's entry (the same live object reference the source node's own card
 * edits). The linking node's entry holds only `{ link }` (+ a fallback
 * value/type used once the wire breaks).
 * DECLARATION PRECEDENCE (the `eval` exception): a linked row whose OWN type
 * is `eval` does NOT mirror — its `value` IS a script (e.g. `return input /
 * 2`), so a data wire cannot be "displayed" through it. Wires are its INPUT:
 * the badge stays `eval` (a `number` source NEVER flips it to `number`), the
 * value cell shows/edits the row's OWN script text, edits commit to the row's
 * OWN entry (never the source node), and at resolution time the wire's
 * resolved value feeds the script's `input` identifier —
 * `nexusNodeValueEval(entry, input)`, @presource/workspace. Every other linked
 * kind (string/number/boolean/select, whether or not it also carries a
 * fallback type) still mirrors the source exactly as before.
 *
 * KEY RENAMING: on OWN rows the value's KEY is itself contentEditable
 * (EditableKey — same uncontrolled pattern as the value editor). A commit
 * rebuilds `node.values` order-preservingly with the key renamed
 * (`nexusRenameKey`, entry carried by reference); the new name must not
 * conflict with any OTHER effective key (own or inherited) — conflicts and
 * empty names revert the field. Inherited keys stay fixed: their names
 * belong to the ancestor that owns them.
 *
 * STRUCTURAL LOCAL STATE (`rowData`): key adds/renames change the KEY SET,
 * which the adapter-time `data.effective`/`data.valueSources` snapshots
 * cannot observe (entry-level VALUE edits flow through them freely — the
 * records hold the same entry references). Add/rename commits therefore
 * carry rebuilt record copies in local state; a genuine canvas re-seed
 * (fresh adapter pass → new `data` identity) resets them.
 * CAVEAT (canvas-wide sync): wires/state on OTHER cards referencing a
 * renamed row's handle go stale until the next canvas re-seed — the link
 * data itself lives on the carried entry and survives intact, and the
 * SOURCE card of a linked-row edit refreshes on the same re-seed (identical
 * to the existing adapter re-seed limitation for tree mutations).
 *
 * ROW REORDER (drag & drop): an OWN value row (never a dimmed inherited one)
 * is HTML5-`draggable`; dropping it over another own row — above/below its
 * midline — rebuilds `node.values` with the moved key spliced to the drop
 * position (`nexusReorderValues`), so the new order is FIRST-CLASS tree data
 * (it rides `tree.json()` saves like positions/sizes). Inherited rows stay
 * fixed: their order belongs to the ancestor that owns them. Display order
 * during the drag lives in local state (`rowOrder`) because `data.effective`
 * is an adapter-time snapshot whose key ORDER does not follow the live
 * rewrite; a stale-`rowOrder` guard re-derives it against the current
 * effective keys on re-seeds. Rows carry `nodrag` when draggable: the HTML5
 * drag gesture must not also start React Flow's pointer card drag (the
 * header/footer remain the card's drag surfaces).
 *
 * HANDLE DOMINANCE (drag arming): the browser starts an HTML5 drag from ANY
 * mousedown+move inside a `draggable` row — including presses on the row's
 * connection handles, where the gesture must mean WIRE LINKING (React Flow's
 * own pointer tracking; stopPropagation cannot veto the browser's native
 * drag). The row's `draggable` attribute is therefore ARMED per gesture: a
 * mousedown that did NOT begin on a `.react-flow__handle` enables dragging
 * for that row, a handle-press (or the next mouseup, or dragend) disarms it
 * (`armRowDrag`). Wire drags on `.react-flow__handle` are always drag-free;
 * row reorders arm exactly as before.
 *
 * HANDLE RE-MEASURE AFTER REORDER: React Flow caches every handle's measured
 * position in the node's internal `handleBounds` — recomputed ONLY when the
 * node mounts and when the wrapper's DIMENSIONS change (NodeRenderer's
 * ResizeObserver → `updateNodeDimensions` with `forceUpdate`,
 * @reactflow/core/dist/esm/index.js). A row REORDER moves every `<Handle>`
 * DOM element vertically while leaving the wrapper's size and the node object
 * untouched, so neither trigger fires and wires would stay anchored at the
 * rows' OLD pixel positions (linkage DATA is key-based and stays correct —
 * only the measured geometry goes stale). The component therefore watches the
 * display key order and calls `useUpdateNodeInternals()` after every commit
 * that changes it, re-anchoring both inbound (target) and outbound (source)
 * wires to their rows' new positions.
 *
 * HANDLE VISIBILITY: a handle renders only when
 * (a) a wire is CONNECTED to it, or
 * (b) the mouse is over the node, or
 * (c) a connection drag is IN FLIGHT and the handle is TYPE-COMPATIBLE
 *     (highlighted). Incompatible handles hide, so an active drag lists every
 *     possible connection target on the canvas.
 * Connected-state reads come from `useEdges()` (live canvas edge state) so
 * freshly drawn/removed wires update visibility without an adapter re-seed.
 *
 * INLINE EDITING: `number`/`string`/`select` value rows are edited DIRECTLY
 * on the card — number/string via a plain contentEditable field, select via
 * the same field plus an autosuggest menu filtered by the typed text (only a
 * listed option commits). BOOLEAN rows are edited by a click-toggle (see
 * BOOLEAN TOGGLE below). Commits write straight into the LIVE tree node
 * (`data.node` IS the tree's own object, the adapter contract in
 * @presource/workspace `NexusFlowNodeData`), so edits flow into `tree.json()`
 * saves. Editing an INHERITED row materializes a Java-style override entry
 * on THIS node (ancestor untouched) — the same rule `nexusFlowConnect`
 * applies to inherited keys. LINKED rows resolve to their terminal source
 * entry (see LINKED ROWS above): they show/edit the ORIGINAL value and the
 * commit lands on the source node, not on this linking node. Untyped rows
 * stay read-only (and ARRAY rows too — see MULTI-INPUT below).
 *
 * BOOLEAN TOGGLE: a `boolean`-typed row renders a click-toggle in the value
 * cell — `[✓] true` / `[ ] false` (`role="switch"`, `aria-checked`) —
 * replacing the old read-only preview. One click flips the value; the commit
 * lands EXACTLY where an inline edit would (own entry in place; INHERITED
 * row → Java-style override materialized on this node; LINKED row → the
 * resolved terminal SOURCE entry). The commit paths (`commitValue`/
 * `commitLinkedValue`) are the same ones the text editors use, widened to
 * accept booleans — no third write channel exists.
 *
 * NODE BYPASS (the header eye): the header NAME cluster carries an eye
 * (`EyeIcon` from @rightless/icons, `role="button"`, `aria-pressed`) right
 * next to the node title. Clicking it flips `node.meta.bypassed`
 * (`setNexusNodeBypassed`, @presource/workspace): a BYPASSED node does no
 * work — every reader of its values resolves PAST it to the value the node
 * itself consumed (its first linked input — `nexusNodeBypassInput` — passed
 * straight through to its outputs, implemented inside `nexusFlowResolveLink`,
 * @presource/workspace). The flag rides `tree.json()` saves via the meta
 * pocket. Feedback: the eye turns red (its `currentColor` stroke), the Shell
 * dims (opacity), and `bridge.refresh()` repaints EVERY card — consumer
 * cards re-route their resolution instantly. Toggling back restores the node.
 *
 * NODE TITLE EDITING: the header NAME is itself contentEditable
 * (`EditableName` — the same uncontrolled pattern as `EditableKey`). A
 * commit writes `node.name` on the live tree node (empty names revert);
 * because the card's MIN-WIDTH derives from the name (see WIDTH below), the
 * local edit-version bump also re-evaluates the resizer clamp. The field is
 * CONTENT-SIZED (`flex: 0 1 auto`, like `EditableBox` in its `ValueCell`):
 * it hugs the typed text instead of grabbing 100% of the header the moment
 * editing starts — shrinking (ellipsis) is reserved for narrow cards, growth
 * goes to the gap before the `#id` cluster.
 *
 * CANVAS BRIDGE (cross-card refresh, delete, unplug): cards mutate the LIVE
 * tree, but sibling cards render from their own render cycles — editing a
 * LINKED row writes into the SOURCE node's entry, which the source card
 * only repaints on its next incidental render ("hover to refresh" symptom).
 * `useNexusCanvasBridge` (./nexus-canvas-bridge) fixes this: every commit
 * path calls `bridge.refresh()`, bumping a provider-level version whose
 * identity change re-renders EVERY consuming card instantly. The bridge
 * also carries the two dashboard-owned actions a card cannot do alone:
 * `deleteNode` (the `#id` dropdown's Delete) and `removeValue` (edge
 * pruning for the drag-out gesture). The DEFAULT bridge is a no-op, so
 * unhosted cards (tests) behave exactly as before.
 *
 * WIDTH: rows are full-width flex (`KeyCluster` fixed, value cell flexes
 * into ALL remaining space and truncates with ellipsis) so the value space
 * follows the card width instead of a hardcoded pixel cap. The card may NOT
 * shrink below the width its content requires: `nexusNodeRequiredWidth`
 * (./flow-node-geometry.ts) measures the header (title + bypass-eye control +
 * `#id` + badges) and every row (key + badge + FULL value text) in monospace
 * advance widths, and the larger of that and the engine's floor
 * `NEXUS_FLOW_NODE_MIN_WIDTH` (@presource/workspace, which persists the layout
 * and owns the renderer contract) becomes `<NodeResizer>`'s `minWidth`.
 *
 * MULTI-INPUT (`[]` array rows): an entry whose `value` is an array is a
 * collector — it accepts MULTIPLE inbound wires (`nexusFlowConnect` appends
 * to `links`, @presource/workspace). The row renders type badge `[]` and a
 * read-only preview of the COLLECTED wire values (each link resolved to its
 * terminal entry, JSON-array stringified); entries without wires show their
 * own array literal.
 *
 * DRAG-OUT REMOVAL: dragging an own row OUTSIDE the card boundary means
 * "remove this value". While the pointer is off-card (tracked via a
 * document-level `dragover` listener against the Shell's rect), the green
 * insertion bar is suppressed (`dropTarget` cleared) and a cursor-following
 * tooltip reads "Remove value '<key>'"; `dragend` in that state commits the
 * removal through `bridge.removeValue` (tree-level unplug +
 * dashboard-owned edge pruning) and rebuilds the card's structural snapshot
 * via `nexusFlowEffectiveValues` (the deleted key may have SHADOWED an
 * ancestor key, which must re-surface). Inherited rows never drag.
 *
 * `#id` MENU: clicking the header id badge toggles a dropdown anchored under
 * it (click-outside / Escape closes). It carries a single destructive item,
 * "Delete", forwarded to `bridge.deleteNode`. The outside-click closer
 * listens on `document` in the CAPTURE phase: React Flow's d3-zoom calls
 * `stopImmediatePropagation()` on pane mousedowns, so a bubble-phase
 * document listener never sees canvas clicks (the menu used to stay open
 * until `#id` was clicked again); capture runs before any pane listener.
 *
 * VALUE TYPE CHANGING: EVERY non-collector value row has a type — the declared
 * one ('number' | 'string' | 'boolean' | 'select' | 'eval') or, when no type
 * is declared, 'any' (the wildcard: takes anything, outputs anything —
 * `nexusValueTypeOf`, @presource/workspace), so EVERY row's type badge is
 * clickable ('select' is offered only when the entry already carries
 * `options`; the others always are). It opens a small dropdown of the value
 * kinds (incl. 'any', check-marked on the current — undeclared reads 'any').
 * Picking one retargets the entry LOCALLY: the `type` is rewritten (picking
 * 'any' keeps the value VERBATIM — no reinterpretation) and, for every other
 * kind, the value is COERCED deterministically
 * (`nexusCoerceValueForType`) from the row's CONTROLLING value (declared
 * rows: the row's own value; mirror rows: the resolved source's value —
 * see LINKED ROWS above). Where the write lands mirrors the inline-edit
 * paths: OWN entries mutate in place; INHERITED rows materialize a
 * Java-style override on this node. A type change NEVER propagates into
 * other nodes: a LINKED row's terminal source entry stays untouched —
 * instead the wire is rechecked against `nexusFlowTypesCompatible` and the
 * link BREAKS when the new type no longer accepts the wire's payload type
 * (string↔string retargeted to number breaks; 'eval' and 'any' are the
 * universal wildcards, so a wire to/from them keeps flowing). The fallback
 * local value is the coerced display value, so a broken row keeps its text.
 * Tree-wide, wires FROM this value into OTHER nodes are swept the same way
 * by the dashboard (`bridge.retypeValue` → `nexusFlowBreakIncompatibleLinks`,
 * @presource/workspace): typed consumers with now-incompatible types lose
 * their wires. Picking a kind on a mirror row whose source declared
 * NOTHING DECLARES it locally — the new local type then rides as the row's
 * fallback declaration; picking 'any' (its effective type) is a no-op close.
 * Collector ('[]') badges are not clickable — an array has no scalar kind.
 *
 * FOOTER: left = the BARE node kind; RIGHT = the hover-only "+" appending a
 * fresh value (with the ensureHeight grow above — the kind is its only other
 * child). NO value count — the "N values" readout was pure noise (the rows ARE the count).
 *
 * Styling: static look via `styledComponent` (`@presource/react`). Handles
 * carry NO inline styles: React Flow's default CSS centers a left/right
 * handle vertically within its nearest positioned ancestor
 * (`.react-flow__handle-left/right { top: 50%; transform: translate(0,-50%) }`,
 * reactflow/dist/style.css) and `Row` is `position: relative`, so each handle
 * lands exactly on its own row's centerline no matter how many rows exist.
 *
 * PACKAGE SPLIT (this file came from `@presource/nexus`, now deprecated): the
 * card is a UI component, so it lives in `@loadscript/workspace` and consumes
 * `@presource/workspace` as the engine underneath it. Two blocks that used to
 * sit in this file are therefore imported, not defined here:
 * - the PURE DATA-EDITING helpers (`nexusReorderKeys`, `nexusReorderValues`,
 *   `nexusRenameKey`, `nexusNewValueKey`, `nexusCoerceValueForType`,
 *   `nexusValueTypeChoices`) — they rewrite tree records, so the engine owns
 *   them (`@presource/workspace`);
 * - the PRESENTATION METRICS (strip heights, border/body budget, monospace
 *   advance widths, `nexusNodeContentHeight`, `nexusNodeRequiredWidth`,
 *   `NexusNodeWidthRow`) — pure CSS arithmetic the engine must stay free of,
 *   so they live next door in `./flow-node-geometry.ts`.
 * Behaviour, prop surface and every rendered string are unchanged.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, useEdges, useUpdateNodeInternals, type NodeProps } from 'reactflow';
import { styledComponent } from '@presource/react';
// isInvalid for the undefined/null edit-text surface (`editTextOf`). The
// string→number coercion helper (`numberEnsures`) travelled to the engine
// together with `nexusCoerceValueForType`, so this file no longer imports it.
import { isInvalid } from '@presource/core';
// RIGHTLESS ICONS — the bypass control is the icon package's eye now (the
// emoji text stand-in retired; see the NODE BYPASS note in the file header).
// The 12px box matches the header's 11px monospace line the glyph sat on, and
// `nexusNodeRequiredWidth` budgets it through `controlPx` (flow-node-geometry.ts).
import { EyeIcon } from '@rightless/icons';
// ── Engine: `@presource/workspace` owns every data-model/semantic symbol ───
// The nexus node/tree model (`nexusNodeValue`, `nexusValueTypeOf`, bypass
// flags, link predicates), the graph surgery the card calls on commit
// (`nexusFlow*`: resolve / effective-values rebuild / type compatibility /
// wire type), and the PURE value-EDITING helpers (`nexusReorderKeys`/
// `nexusReorderValues`/`nexusRenameKey`/`nexusNewValueKey`/
// `nexusCoerceValueForType`/`nexusValueTypeChoices`). This component only
// RENDERS that model and writes back through it — the split rule is: the
// engine owns graph semantics, the UI owns pixels. Nothing below re-defines a
// symbol from this import list.
import {
    isNexusNodeBypassed,
    isNexusNodeLink,
    NEXUS_FLOW_NODE_MIN_WIDTH,
    NEXUS_FLOW_SOURCE_HANDLE_PREFIX,
    NEXUS_NODE_TYPE_CUSTOM,
    nexusCoerceValueForType,
    nexusFlowEffectiveValues,
    nexusFlowResolveLink,
    nexusFlowTypesCompatible,
    nexusFlowWireType,
    nexusNewValueKey,
    nexusNodeValue,
    nexusRenameKey,
    nexusReorderKeys,
    nexusReorderValues,
    nexusValueTypeChoices,
    nexusValueTypeOf,
    setNexusNodeBypassed,
    type NexusFlowLinkResolution,
    type NexusFlowNodeData,
    type NexusNodeId,
    type NexusNodeLink,
    type NexusNodeResolver,
    type NexusNodeValue,
    type NexusNodeValues,
    type NexusValueType,
} from '@presource/workspace';
// ── Presentation metrics (UI-owned, see ./flow-node-geometry.ts) ───────────
// CSS-derived strip heights, the body padding, and the monospace width budget.
// SPLIT RULE: the engine (@presource/workspace) owns the PERSISTED layout data
// (`meta.pos`/`meta.size`) and the renderer contract — including the wrapper's
// default and floor widths (`NEXUS_FLOW_NODE_DEFAULT_WIDTH` /
// `NEXUS_FLOW_NODE_MIN_WIDTH`); what only exists while a card is PAINTED —
// glyph advances, strip heights, what a row costs — lives in this package.
import {
    NEXUS_NODE_BODY_PADDING_BOTTOM,
    NEXUS_NODE_FOOTER_HEIGHT,
    NEXUS_NODE_HEADER_HEIGHT,
    NEXUS_NODE_ROW_HEIGHT,
    nexusNodeContentHeight,
    nexusNodeRequiredWidth,
} from './flow-node-geometry';
import { useNexusConnectionDrag } from './nexus-connection-drag';
import { useNexusCanvasBridge } from './nexus-canvas-bridge';

// ── Styled pieces (static look only) ────────────────────────────────────────
// The card's geometry constants and the width/height budget helpers used to be
// declared here; they now come from `./flow-node-geometry.ts` (UI-owned) and
// the record-rewriting helpers from `@presource/workspace` (engine-owned). The
// styled pieces below reference the imported metrics by the SAME names, so no
// rendering behavior changed.

// Dark shell mimicking a ComfyUI node card. Width was previously hardcoded to
// 208 here; sizing now comes from the reactflow WRAPPER (`node.style`, seeded
// from `node.meta.size` by the adapter, driven by `<NodeResizer>` during a
// drag) — the Shell simply fills the wrapper. `overflow` must stay 'visible'
// (the default): handles hang 4px past the row edges (.react-flow__handle-
// left/right sit at -4px) and would be clipped by `overflow: hidden`; the
// Header/Footer round their own outer corners to keep the card silhouette
// instead. Column flex: Header (fixed) → Body (flex:1) → Footer (fixed) so a
// card grown LARGER than its content pools the slack above the footer
// (shrinking below content is impossible — see MIN-HEIGHT CLAMP above).
// `boxSizing: border-box` is EXPLICIT: the 2px of top/bottom border then
// deterministically consume wrapper height, and `nexusNodeContentHeight`
// charges exactly `NEXUS_NODE_BORDER_HEIGHT` for them. `bypassed` DIMS the
// whole card (the node does no work) — a STRING value, not the number 0.55:
// prop-driven values pass through styleStructure's number→rem conversion
// (Row's CAVEAT), and opacity must stay unitless.
const Shell = styledComponent<{ bypassed?: boolean }>('div', {
    width: '100%',
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    boxSizing: 'border-box',
    background: '#1e1e28',
    border: '1px solid #34344a',
    borderRadius: 6,
    fontFamily: 'monospace',
    fontSize: 11,
    color: '#d5d5e0',
    opacity: ({ bypassed }) => (bypassed ? '0.55' : undefined),
    // Ref-cast (same documented pattern as EditableBox/FlowHandle): the Shell
    // element's live rect bounds the drag-out REMOVAL gesture — styled-
    // component's BuilderType lacks `ref`, but Emotion forwards it at runtime.
    // The cast re-adds the custom `bypassed` prop the function value requires.
}) as unknown as React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLDivElement> & React.HTMLAttributes<HTMLElement> & { bypassed?: boolean }
>;

// Title bar: NAME on the left, `#id` (with ancestry/cycle badges) on the right.
// Top corners rounded by hand (Shell intentionally has no overflow clipping).
// flexShrink 0: the title strip never yields when the card is collapsed.
const Header = styledComponent('div', {
    height: NEXUS_NODE_HEADER_HEIGHT,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingRight: 8,
    background: '#2a2a3c',
    color: '#ffffff',
    fontWeight: 600,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
});

// The row region between Header and Footer: `flex: 1` so a card grown taller
// than its content pools the empty space here; `minHeight: 0` so a card at
// exactly content height never fights the flex default minimum. No clipping
// of any kind: the resizer's content-height floor (nexusNodeContentHeight)
// guarantees rows always fit, and the select autosuggest menu must overhang
// the card freely. `paddingBottom` is the breathing gap under the FINAL row
// — its value is charged into `nexusNodeContentHeight`
// (NEXUS_NODE_BODY_PADDING_BOTTOM), so the resizer clamp lands at the
// padding's outer edge instead of flush against the last row's text.
const Body = styledComponent('div', {
    flex: 1,
    minHeight: 0,
    paddingBottom: NEXUS_NODE_BODY_PADDING_BOTTOM,
});

// Footer bar — every node gets one. Left: the node's kind (`type`); RIGHT
// (hover-only): the "+" value appender — with only these two children,
// `space-between` pins the button flush right. NO permanent right-side
// content (the "N values" count was removed — pure noise). Same background as the Header for a frame
// look, bottom corners rounded by hand (mirrors the Header's top rounding,
// both compensating Shell's mandatory `overflow: visible`). flexShrink 0
// pairs with the Header's: vertical space adjustments happen inside Body only.
const Footer = styledComponent('div', {
    height: NEXUS_NODE_FOOTER_HEIGHT,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 8,
    paddingRight: 8,
    background: '#2a2a3c',
    borderTop: '1px solid #34344a',
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
    fontSize: 9,
    color: '#8f8fa3',
});

// The node's display name — now EDITABLE (EditableName renders this box as a
// contentEditable surface). `flex: '0 1 auto'`: the field is CONTENT-SIZED
// (the same hug-the-text behavior as EditableBox inside its flexed
// ValueCell) — the old `1 1 auto` grabbed 100% of the header's free width
// the moment editing started. It may still SHRINK (minWidth 0 + ellipsis)
// when the card is narrow, but never grows past its text; the Header's
// space-between keeps the `#id` cluster pinned right regardless. Ref-cast —
// same documented pattern as EditableBox.
const NameBox = styledComponent('span', {
    flex: '0 1 auto',
    minWidth: 0,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    cursor: 'text',
    userSelect: 'text',
    paddingLeft: 2,
    paddingRight: 2,
    borderBottom: '1px dashed #4a4a66',
}) as unknown as React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLSpanElement> & React.HTMLAttributes<HTMLElement>
>;

// Right-aligned header cluster: ancestry/cycle badges followed by the id.
const HeaderRight = styledComponent('span', {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
});

// LEFT-aligned header cluster: the editable name with the bypass eye glued
// NEXT TO THE TITLE (the Header's space-between spreads [left cluster,
// right cluster] — without this grouping the eye would drift mid-header).
// `flex: '0 1 auto'` + `minWidth: 0` mirrors NameBox's content-sizing: the
// cluster hugs the title text and SHRINKS (ellipsis) on narrow cards, while
// the right cluster stays pinned at the edge via flexShrink 0.
const HeaderLeft = styledComponent('span', {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    flex: '0 1 auto',
    minWidth: 0,
    overflow: 'hidden',
});

// The bypass eye's square edge, in px — ONE constant shared by the rendered
// EyeIcon and the width budget (`controlPx` below), so the clamp can never
// drift from the glyph it measures.
const NEXUS_BYPASS_EYE_SIZE = 12;

// The bypass EYE next to the node title (NODE BYPASS in the docstring):
// click flips `meta.bypassed`, so a bypassed node passes its first linked
// input straight through to its outputs (`nexusFlowResolveLink`,
// @presource/workspace). Feedback states: ACTIVE node → plain dimmed eye;
// BYPASSED node → red eye (the glyph is an SVG icon now — a text
// line-through cannot paint across it, so the red `currentColor` tint IS
// the strike; aria-pressed mirrors the flag for tests/screen readers).
// `userSelect: 'none'` — the header name beside it is a text surface, but
// the eye is a button, never selectable text. flexShrink 0: the eye is
// required chrome, only the title may collapse.
const BypassEye = styledComponent<{ bypassed?: boolean }>('span', {
    flexShrink: 0,
    cursor: 'pointer',
    userSelect: 'none',
    fontWeight: 400,
    lineHeight: 1,
    opacity: ({ bypassed }) => (bypassed ? undefined : '0.45'),
    color: ({ bypassed }) => (bypassed ? '#e06b6b' : undefined),
});

// Anchor for the `#id` badge + its dropdown menu: `position: relative` so
// NodeMenu drops absolutely BELOW the badge, right-aligned. `display: flex`
// keeps the badge glyph vertically centered with its badge siblings.
const IdAnchor = styledComponent('span', {
    position: 'relative',
    display: 'flex',
    alignItems: 'center',
    // Ref-cast — the click-outside closer needs anchorRef.contains(target).
}) as unknown as React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLSpanElement> & React.HTMLAttributes<HTMLElement>
>;

// Muted id badge inside the header. Doubles as the menu trigger (click) —
// pointer cursor + title hint advertise that.
const IdBadge = styledComponent('span', {
    opacity: 0.6,
    fontWeight: 400,
    cursor: 'pointer',
});

// The `#id` dropdown — a compact menu hanging off IdAnchor. Right-aligned to
// the badge so it opens INWARD (the badge sits on the card's right edge).
// zIndex 30 clears the select autosuggest menu's 20.
const NodeMenu = styledComponent('div', {
    position: 'absolute',
    right: 0,
    top: '100%',
    zIndex: 30,
    minWidth: 72,
    background: '#2a2a3c',
    border: '1px solid #34344a',
    borderRadius: 4,
    boxShadow: '0 4px 10px rgba(0, 0, 0, 0.45)',
});

// One `#id` menu row; `danger` paints destructive actions red (Delete).
// STRING color returns only — see Row's styleStructure rem-conversion CAVEAT.
const NodeMenuItem = styledComponent<{ danger?: boolean }>('div', {
    display: 'flex',
    alignItems: 'center',
    height: 20,
    paddingLeft: 8,
    paddingRight: 8,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    fontWeight: 400,
    color: ({ danger }) => (danger ? '#e06b6b' : '#c9c9d9'),
});

// The drag-out REMOVAL tooltip — follows the pointer (fixed coordinates
// passed as px STRINGS: function values run through styleStructure, which
// passes strings verbatim — numbers would hit the rem conversion, Row's
// CAVEAT). pointerEvents none: it must never intercept the drag itself.
const RemoveTooltip = styledComponent<{ x: string; y: string }>('div', {
    position: 'fixed',
    left: ({ x }) => x,
    top: ({ y }) => y,
    zIndex: 30,
    pointerEvents: 'none',
    paddingTop: 3,
    paddingBottom: 3,
    paddingLeft: 7,
    paddingRight: 7,
    background: '#402020',
    border: '1px solid #7a4444',
    borderRadius: 4,
    fontSize: 10,
    color: '#f0b0b0',
    whiteSpace: 'nowrap',
});

// "extends <parentId>" ancestry cue in the header (Java-style inheritance).
const ExtendsBadge = styledComponent('span', {
    fontSize: 9,
    fontWeight: 400,
    color: '#b28fe0',
});

// One value row; `relative` so absolutely-placed handles anchor correctly.
// `dim` marks INHERITED rows (entry supplied by an ancestor, not this node).
// `dragging` fades the row being HELD by a reorder drag; `dropSide` draws the
// 2px green insertion line on the hovered target's top ('before') or bottom
// ('after') edge — inset box-shadows, so the row geometry never shifts.
// CAVEAT: function-returned values pass through `styleStructure`, which
// converts NUMBERS to rem ((n*8)/16) — unitless properties (opacity, zIndex,
// fontWeight...) must therefore be returned as STRINGS ('0.5' passes through
// verbatim; 0.5 would become the invalid '0.25rem' and be dropped).
const Row = styledComponent<{ dim?: boolean; dragging?: boolean; dropSide?: 'before' | 'after' }>('div', {
    position: 'relative',
    height: NEXUS_NODE_ROW_HEIGHT,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingLeft: 14,
    paddingRight: 14,
    borderTop: '1px solid #262635',
    opacity: ({ dim, dragging }) => (dragging ? '0.35' : dim ? '0.5' : undefined),
    cursor: ({ dim }) => (dim ? undefined : 'grab'),
    boxShadow: ({ dropSide }) =>
        dropSide === 'before' ? 'inset 0 2px 0 #7be07b' : dropSide === 'after' ? 'inset 0 -2px 0 #7be07b' : undefined,
});

// The value's key (its input-slot name). Renders inside `KeyCluster`, glued
// to its TypeBadge. Used for INHERITED rows (their names belong to the
// ancestor — read-only); OWN rows render the editable KeyBox instead.
const Key = styledComponent('span', { color: '#9ecbff' });

// The contentEditable key surface for OWN rows. Same color as Key so a row
// does not restyle when the editor replaces the static label; the dashed
// underline is the only "click to rename" affordance (mirrors EditableBox's
// value affordance). Same ref-cast pattern as EditableBox/FlowHandle:
// styledComponent's BuilderType lacks `ref`, but the underlying Emotion
// styled() forwards it at runtime.
const KeyBox = styledComponent('span', {
    color: '#9ecbff',
    cursor: 'text',
    userSelect: 'text',
    paddingLeft: 2,
    paddingRight: 2,
    borderBottom: '1px dashed #4a4a66',
}) as unknown as React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLSpanElement> & React.HTMLAttributes<HTMLElement>
>;

// Left-hand cluster: the key label with its type badge INLINE right beside
// it. The Row's `space-between` spreads its DIRECT children across the full
// row width, so a bare `<Key> <TypeBadge> <Preview>` sequence renders the
// badge drifting mid-row — visually detached from the column it describes.
// Grouping key + badge into ONE flex child keeps `[label type]` reading as a
// single unit on the row's left; the rest of the row space goes to Preview.
// `flexShrink: 0` — the label+badge are the row's REQUIRED baseline (the
// WIDTH restriction budgets them in full); truncation belongs to the value
// cell, never to the key.
const KeyCluster = styledComponent('span', {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
});

// The value type badge (number/string/boolean/select/eval/any). Every value
// has a type — an UNDECLARED one reads 'any' (the wildcard, see
// `nexusValueTypeOf`), so there is no dimmed "absent" state. Sits IMMEDIATELY
// after the Key inside KeyCluster — never floats mid-row.
// Array-typed (multi-input) rows render '[]' (component-side text choice).
// `clickable` (every non-collector row) adds the pointer cursor — clicking
// opens the type-change dropdown (see VALUE TYPE CHANGING in the docstring).
const TypeBadge = styledComponent<{ clickable?: boolean }>('em', {
    fontStyle: 'normal',
    fontSize: 9,
    paddingLeft: 4,
    paddingRight: 4,
    borderRadius: 3,
    cursor: ({ clickable }) => (clickable ? 'pointer' : undefined),
    background: '#34344a',
    color: '#c9a86b',
});

// Anchor for the type badge + its type-change dropdown: `position: relative`
// so TypeMenu drops absolutely BELOW the badge, LEFT-aligned (the badge sits
// on the row's left cluster). `display: inline-flex` keeps the badge on the
// text baseline with its key-label sibling. Ref-cast — same documented
// pattern as EditableBox/IdAnchor: the click-outside closer needs
// anchor.contains(target), and anchors are per row (a Map keyed by value
// key, fed by callback refs).
const BadgeAnchor = styledComponent('span', {
    position: 'relative',
    display: 'inline-flex',
    alignItems: 'center',
}) as unknown as React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLSpanElement> & React.HTMLAttributes<HTMLElement>
>;

// The type-change dropdown hanging off a badge. LEFT-aligned (mirrors
// NodeMenu's `right: 0` inward-open rule — the badge is on the row's LEFT
// edge). zIndex 30 matches NodeMenu (clears the select autosuggest's 20).
const TypeMenu = styledComponent('div', {
    position: 'absolute',
    left: 0,
    top: '100%',
    zIndex: 30,
    minWidth: 72,
    background: '#2a2a3c',
    border: '1px solid #34344a',
    borderRadius: 4,
    boxShadow: '0 4px 10px rgba(0, 0, 0, 0.45)',
});

// One type-choice row — reuses NodeMenuItem's look (defined in the `#id`
// menu section above); the current type renders with a check prefix (JSX).

// The current value preview (or the inbound link reference / collected
// multi-wire payload). `flex: 1` + `minWidth: 0`: the preview absorbs ALL
// free row space (the old hardcoded `maxWidth: 90` truncated values while a
// gap gaped between label and value) and shrinks WITH the card — ellipsis
// engages only when the card itself is narrow. `textAlign: right` keeps the
// text pinned to the row's right edge as the cell grows.
const Preview = styledComponent('span', {
    flex: 1,
    minWidth: 0,
    marginLeft: 6,
    textAlign: 'right',
    color: '#8f8fa3',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
});

// Wrapper of the EDITABLE value field: anchors the select suggestion menu
// (position: relative). Same flex contract as Preview (`flex: 1` fills the
// row, `justifyContent: flex-end` right-pins the field) so a row never jumps
// when swapping between read-only and editable previews.
const ValueCell = styledComponent('span', {
    position: 'relative',
    flex: 1,
    minWidth: 0,
    marginLeft: 6,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
});

// Wrapper of the BOOLEAN TOGGLE: identical flex contract to ValueCell
// (`flex: 1`, right-pinned), so a row never jumps when a type-change swaps a
// row between the text editor and the switch.
const ToggleCell = styledComponent('span', {
    flex: 1,
    minWidth: 0,
    marginLeft: 6,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
});

// The clickable boolean switch itself (`[✓] true` / `[ ] false`,
// role="switch"). `checked` paints the true state in the same green accent
// as the insertion bar/add button; the false state keeps the muted preview
// color. The dashed underline is the same "click to change" affordance the
// editable text fields use — a boolean row must read as editable at a
// glance. STRING colors/opacity only (Row's styleStructure CAVEAT).
const ToggleBox = styledComponent<{ checked?: boolean }>('span', {
    cursor: 'pointer',
    userSelect: 'none',
    whiteSpace: 'nowrap',
    paddingLeft: 2,
    paddingRight: 2,
    borderBottom: '1px dashed #4a4a66',
    color: ({ checked }) => (checked ? '#7be07b' : '#8f8fa3'),
});

// The contentEditable surface for inline value editing. Same metric profile
// as Preview (ellipsis/nowrap; `maxWidth: '100%'` caps the field at the
// flexed cell width — the WIDTH section explains why 90px hardcoding died)
// so a row does not jump when swapping between read-only and editable
// previews; `overflow: hidden` keeps the 22px row height fixed while typing
// (over-long text scrolls out of view). The dashed underline is the ONLY
// "click to type" affordance — the row stays flat otherwise. `userSelect:
// 'text'` re-enables text selection, which reactflow's node CSS suppresses
// card-wide.
// REF: styledComponent's BuilderType lacks `ref` in its type surface, but the
// underlying Emotion styled() forwards refs at runtime — cast to the
// ref-carrying surface (the documented pattern, same as FlowHandle's casts).
const EditableBox = styledComponent('span', {
    color: '#d5d5e0',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    cursor: 'text',
    userSelect: 'text',
    paddingLeft: 2,
    paddingRight: 2,
    borderBottom: '1px dashed #4a4a66',
}) as unknown as React.ForwardRefExoticComponent<
    React.RefAttributes<HTMLSpanElement> & React.HTMLAttributes<HTMLElement>
>;

// Autosuggest menu for 'select' values — drops BELOW the field. `right: 0`
// grows it leftward from the field's right edge, so wide options stay
// readable on narrow cards. Shell intentionally keeps `overflow: visible`
// (see Shell), letting the menu overhang the card edge freely.
const Menu = styledComponent('div', {
    position: 'absolute',
    right: 0,
    top: '100%',
    zIndex: 20,
    minWidth: '100%',
    maxHeight: 140,
    overflowY: 'auto',
    background: '#2a2a3c',
    border: '1px solid #34344a',
    borderRadius: 4,
    boxShadow: '0 4px 10px rgba(0, 0, 0, 0.45)',
});

// One suggestion row; `hot` marks the keyboard/mouse-highlighted candidate.
// CAVEAT: function-returned values pass through `styleStructure` — keep
// STRING returns (Row's CAVEAT explains the number→rem conversion trap).
const MenuItem = styledComponent<{ hot?: boolean }>('div', {
    display: 'flex',
    alignItems: 'center',
    height: 18,
    paddingLeft: 6,
    paddingRight: 6,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    background: ({ hot }) => (hot ? '#3d3d55' : undefined),
    color: ({ hot }) => (hot ? '#ffffff' : '#c9c9d9'),
});

// "from #id" attribution suffix on inherited rows. `flexShrink: 0` — the
// attribution is required context (the WIDTH restriction budgets it in
// full); the flexing value cell yields first.
const SourceBadge = styledComponent('span', {
    fontSize: 9,
    color: '#b28fe0',
    flexShrink: 0,
    marginLeft: 6,
});

// The footer's hover-only "+" button (appends a fresh value). It is the
// Footer's SECOND flex child: the bare kind is its only other child, so
// `space-between` pins the kind left and this button RIGHT — and the kind
// text never shifts whether or not the button is mounted. Bare
// button reset (transparent, no border) — it is pure text, not chrome.
const AddValueButton = styledComponent('button', {
    padding: 0,
    border: 'none',
    background: 'transparent',
    color: '#7be07b',
    cursor: 'pointer',
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: 700,
    lineHeight: 1,
});

// Cycle warning in the header (inheritance cycle detected during adapt).
const CycleBadge = styledComponent('span', {
    fontSize: 9,
    fontWeight: 400,
    color: '#e06b6b',
});

// A connection handle with visibility + compatibility-highlight states.
// The base CANNOT be reactflow's `<Handle>` directly: `Handle` spreads
// leftover props onto its root div (@reactflow/core/dist/esm/index.mjs —
// `{ …, ref, ...rest }` in its createElement), and Emotion forwards ALL props
// through custom-component bases, so `hidden`/`hot` would leak into the DOM
// (`hidden` is a REAL HTML attribute → display:none → reactflow could not
// measure or drop on the handle at all). `HandleBase` interposes and strips
// the two styling-only props; everything else (id/type/position/className —
// Handle merges `className` into its cc() class list) flows through.
// `hidden` itself uses opacity + pointerEvents (not display:none) for the same
// reason: reactflow measures handle geometry from the live DOM.
type FlowHandleFlags = { hidden?: boolean; hot?: boolean };
const HandleBase: React.FC<React.ComponentProps<typeof Handle> & FlowHandleFlags> = ({
    hidden: _hidden,
    hot: _hot,
    ...handleProps
}) => <Handle {...handleProps} />;
// The custom-prop cast: styledComponent's BuilderType only knows HTML +
// custom props, but FlowHandle must also accept reactflow's HandleProps
// (id/type/position). The base is cast so BuilderType carries the flags for
// the style functions; the RESULT is cast back to the full public surface
// (Handle props + flags). Runtime is unaffected — HandleBase strips the
// flags before forwarding (see above).
const FlowHandle = styledComponent<FlowHandleFlags>(HandleBase as unknown as React.FC, {
    // String '0', not number 0: styleStructure remaps numbers through the rem
    // conversion (see Row's CAVEAT above), and `undefined` emits NO override
    // (the default reactflow handle look stays untouched when visible).
    opacity: ({ hidden }) => (hidden ? '0' : undefined),
    pointerEvents: ({ hidden }) => (hidden ? 'none' : undefined),
    background: ({ hot }) => (hot ? '#7be07b' : undefined),
    borderColor: ({ hot }) => (hot ? '#7be07b' : undefined),
    boxShadow: ({ hot }) => (hot ? '0 0 6px 2px rgba(123, 224, 123, 0.55)' : undefined),
    transition: 'opacity 120ms ease, box-shadow 120ms ease',
}) as unknown as React.FC<React.ComponentProps<typeof Handle> & FlowHandleFlags>;

// ── Value preview formatting ────────────────────────────────────────────────

// The value cell's read-only text: the REF text for a DANGLING/CYCLIC mirror
// link (nothing to show — `refLink` set by the caller), otherwise the value
// of the entry the row DISPLAYS (`shownEntry`: the resolved terminal for
// mirror rows, the row's OWN entry for unlinked/declared rows): objects
// serialize compactly, undefined reads as an em dash.
const previewOf = (shownEntry: NexusNodeValue, refLink: NexusNodeLink | null): string => {
    if (refLink) return `← ${refLink[0]}:${refLink[1]}`;
    if (shownEntry.value === undefined) return '—';
    return typeof shownEntry.value === 'object' ? JSON.stringify(shownEntry.value) : String(shownEntry.value);
};

// MULTI-INPUT (`[]`) rows: the preview of a collector entry is the JSON
// array of its wires' RESOLVED terminal values (each `links` element is
// walked through `nexusFlowResolveLink` exactly like a scalar link —
// dangling wires read as JSON `null`). Wire-free collectors show their own
// array literal. Returns `null` for non-collector entries (no `links` list)
// so callers fall back to `previewOf`.
const multiPreviewOf = (entry: NexusNodeValue, resolve: NexusNodeResolver): string | null => {
    if (!Array.isArray(entry.links)) return null;
    const wires = entry.links.filter(isNexusNodeLink);
    if (wires.length === 0) return JSON.stringify(Array.isArray(entry.value) ? entry.value : []);
    return JSON.stringify(wires.map((wire) => nexusFlowResolveLink({ value: undefined, link: wire }, resolve)?.entry.value));
};

// ── Boolean toggle presentation ────────────────────────────────────────────

// The boolean row's display/toggle text — the SINGLE source of truth shared
// by the width budget (`rowsData[].previewText`) and the rendered switch, so
// the min-width clamp always measures exactly what is on screen. The
// bracketed check box is the ASCII-safe affordance (✓ already ships in the
// badge dropdown's check marks); truthiness driving BOTH the text and the
// switch state keeps them from ever diverging.
const toggleTextOf = (entry: NexusNodeValue): string => (entry.value ? '[✓] true' : '[ ] false');

// ── Inline value editing ────────────────────────────────────────────────────
//
// Which rows edit INLINE (contentEditable) on the card — decided by the row's
// CONTROLLING entry (declaration precedence, LINKED ROWS above):
// - `number` / `string` / `eval` entries — free text, validated/parsed on
//   commit (eval commits the RAW script text; it runs at resolution time via
//   `nexusNodeValueEval` — with the wire's resolved value bound as the
//   script's `input` when the row carries a link, node.ts — never at
//   edit/render time);
// - `select` entries WITH options — free text that filters the option list
//   (autosuggest); only a listed option commits.
// DECLARED linked rows edit their OWN value (the wire is their input — the
// commit never touches the source node); MIRROR rows edit their resolved
// TERMINAL source entry. Everything else never becomes a text field:
// DANGLING mirror rows (the link-carrying entry itself, nothing to resolve
// to) have no edit surface, 'any' (undeclared) rows have no parse rule — they
// are read-only previews whose type changes only through the badge dropdown,
// boolean rows edit through the CLICK-TOGGLE instead (BooleanToggle below —
// no free text to validate).

// `control` is the row's CONTROLLING entry — the entry the row displays and
// edits against (see the rowsData DECLARATION PRECEDENCE note + LINKED ROWS
// above): its OWN entry for eval-declared/unlinked rows, the resolved source
// terminal for mirror rows. Only the value KIND decides editability: the
// link guard of the old "pure reference" rule is gone, because a MIRROR row's
// control IS the source terminal (link null), and a DECLARED eval row edits
// its OWN script even though its entry also carries a link.
const isEditableEntry = (control: NexusNodeValue): boolean =>
    control.type === 'string' ||
    control.type === 'number' ||
    control.type === 'eval' ||
    (control.type === 'select' && (control.options?.length ?? 0) > 0);

// The editable field's canonical text — the empty string for null/undefined
// (the read-only preview's em dash '—' is a display stand-in, never an
// editing surface).
const editTextOf = (entry: NexusNodeValue): string => (isInvalid(entry.value) ? '' : String(entry.value));

type EditablePreviewProps = {
    entry: NexusNodeValue;
    onCommit: (next: string | number) => void;
};

/**
 * contentEditable value field (+ autosuggest menu for 'select' entries).
 *
 * UNCONTROLLED WHILE FOCUSED: React owns the initial text; typing is plain
 * DOM mutation. React reconciles children only when the PROP changes, so
 * hover/drag-driven re-renders (identical props) never clobber typed text or
 * the caret. After a commit the parent re-renders with the new prop value,
 * and React rewrites the text (the caret is already gone via the blur).
 *
 * ONE COMMIT PATH: every interaction (blur, Enter, suggestion mousedown,
 * Escape) funnels into `commit()`. Enter/mousedown/Escape merely stage the
 * field's textContent (the suggestion / the reverted text), call `commit()`
 * directly, and then blur for real-browser caret cleanup — they do NOT rely
 * on a synthetic blur event (jsdom does not treat contentEditable elements
 * as focusable, so `el.blur()` may dispatch nothing in tests).
 */
const EditablePreview = ({ entry, onCommit }: EditablePreviewProps) => {
    const spanRef = useRef<HTMLSpanElement | null>(null);
    // Autosuggest state (select rows only): menu open flag, typed filter
    // text, and the keyboard/mouse-highlighted match index.
    const [open, setOpen] = useState(false);
    const [filter, setFilter] = useState('');
    const [highlight, setHighlight] = useState(0);

    const isSelect = entry.type === 'select';
    const options = entry.options ?? [];
    // An empty filter lists ALL options; typed text filters case-insensitively.
    const matches = isSelect ? options.filter((o) => o.toLowerCase().includes(filter.toLowerCase())) : [];

    // THE commit path: read the field text, validate by value kind, emit.
    // Anything that does not commit is REVERTED to the canonical text by
    // hand — a foreign DOM mutation React will not repair on its own (its
    // rendered child prop did not change when nothing committed).
    const commit = () => {
        const span = spanRef.current;
        if (!span) return;
        setOpen(false);
        // Single-line field: pasted newlines are stripped and outer whitespace
        // trimmed — the row must stay one fixed-height line.
        // `.replace(/\n/g)` not `.replaceAll` — the package tsconfig lib
        // predates ES2021.
        const raw = (span.textContent ?? '').replace(/\n/g, '').trim();
        let committed = false;
        if (isSelect) {
            // Commit ONLY a listed option (case-insensitive match stores the
            // canonical option casing); free text reverts to the current value.
            const hit = options.find((o) => o.toLowerCase() === raw.toLowerCase());
            if (hit !== undefined && hit !== entry.value) {
                onCommit(hit);
                committed = true;
            }
        } else if (entry.type === 'number') {
            const parsed = +raw;
            // Empty/non-numeric text is NOT a number edit — revert instead of
            // silently coercing to 0 (numberEnsures' fallback would hide typos).
            if (raw !== '' && !Number.isNaN(parsed) && parsed !== entry.value) {
                onCommit(parsed);
                committed = true;
            }
        } else {
            if (raw !== entry.value) {
                onCommit(raw);
                committed = true;
            }
        }
        if (!committed) span.textContent = editTextOf(entry);
    };

    // Stages `text` into the field, then runs THE commit path on it (Enter
    // and suggestion picks converge here), and blurs for focus cleanup.
    const commitStaged = (text: string) => {
        if (spanRef.current) spanRef.current.textContent = text;
        commit();
        spanRef.current?.blur();
    };

    const onInput = () => {
        if (!isSelect) return;
        // Typing re-filters the menu and resets the highlight to the first
        // match (the option Enter would pick).
        setFilter(spanRef.current?.textContent ?? '');
        setHighlight(0);
        setOpen(true);
    };

    const onFocus = () => {
        if (!isSelect) return;
        // A fresh focus opens the FULL list — the current value must not
        // pre-filter the menu down to itself.
        setFilter('');
        setHighlight(0);
        setOpen(true);
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            // Single-line field — swallow the newline, then commit (staging
            // the highlighted suggestion first when the menu is up).
            e.preventDefault();
            if (isSelect && open && matches.length > 0) {
                commitStaged(matches[Math.min(highlight, matches.length - 1)]);
            } else {
                commit();
                spanRef.current?.blur();
            }
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            // Revert to the current value text; the commit sees the OLD text
            // and writes nothing.
            commitStaged(editTextOf(entry));
            return;
        }
        if (isSelect && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            // Caret must not jump to the text edge — the arrows walk the menu.
            e.preventDefault();
            setOpen(true);
            setHighlight((h) => {
                const next = h + (e.key === 'ArrowDown' ? 1 : -1);
                return Math.min(Math.max(next, 0), Math.max(matches.length - 1, 0));
            });
        }
    };

    // mousedown + preventDefault keeps focus on the field: a plain onClick
    // would let the browser blur FIRST and swallow the pick.
    const pick = (option: string) => (e: React.MouseEvent) => {
        e.preventDefault();
        commitStaged(option);
    };

    return (
        // `nodrag`/`nowheel`: reactflow's drag/pan handlers must ignore
        // interactions inside the field — clicks place the caret and select
        // text, they never move the card.
        <ValueCell className="nodrag nowheel">
            <EditableBox
                ref={spanRef}
                contentEditable
                // React owns only the INITIAL text; typing is uncontrolled DOM
                // (see the header) — the managed-children warning does not apply.
                suppressContentEditableWarning
                spellCheck={false}
                onFocus={onFocus}
                onBlur={commit}
                onInput={onInput}
                onKeyDown={onKeyDown}
            >
                {editTextOf(entry)}
            </EditableBox>
            {isSelect && open && matches.length > 0 && (
                <Menu role="listbox" className="nodrag">
                    {matches.map((option, index) => (
                        <MenuItem
                            key={option}
                            role="option"
                            aria-selected={index === highlight}
                            hot={index === highlight}
                            onMouseEnter={() => setHighlight(index)}
                            onMouseDown={pick(option)}
                        >
                            {option}
                        </MenuItem>
                    ))}
                </Menu>
            )}
        </ValueCell>
    );
};

// ── Inline boolean toggling ────────────────────────────────────────────────

type BooleanToggleProps = {
    /** The SHOWN entry (own, override, or a link's resolved terminal entry). */
    entry: NexusNodeValue;
    /** Flip commit — the caller routes it exactly like an inline edit. */
    onCommit: (next: boolean) => void;
};

/**
 * Click-toggle for a `boolean` value row (`BOOLEAN TOGGLE` in the docstring).
 * Purely PRESENTATIONAL: the commit lands through the caller-provided
 * `onCommit` (own / inherited-override / linked-terminal routing lives in the
 * parent), and the displayed state re-derives from the entry on the next
 * render — no local mirror state. One click emits the truthy flip
 * (`!entry.value` — a loose truthiness flip so even a hand-edited non-boolean
 * payload finds a definite side).
 */
const BooleanToggle = ({ entry, onCommit }: BooleanToggleProps) => (
    // `nodrag`/`nowheel`: the click is a switch gesture — it never drags the
    // card or pans the canvas (same shielding as EditablePreview's cell).
    <ToggleCell className="nodrag nowheel">
        <ToggleBox
            role="switch"
            aria-checked={entry.value ? true : false}
            checked={!!entry.value}
            title="Toggle value"
            onClick={() => onCommit(!entry.value)}
        >
            {toggleTextOf(entry)}
        </ToggleBox>
    </ToggleCell>
);

// ── Inline key (value-name) editing ────────────────────────────────────────

type EditableKeyProps = {
    /** The value's CURRENT key — the canonical text the field reverts to. */
    name: string;
    /** Rename attempt; returns true when applied, false → the field reverts. */
    onCommit: (next: string) => boolean;
};

/**
 * contentEditable editor for a value's KEY (its name on the node's left
 * cluster). Same uncontrolled-while-focused pattern as EditablePreview:
 * React owns only the initial text, commits funnel through ONE path (blur /
 * Enter), Escape reverts without calling onCommit. A REJECTED rename
 * (`onCommit` false — empty text or a name CONFLICTING with another
 * effective key) reverts the field's text to the current key by hand.
 */
const EditableKey = ({ name, onCommit }: EditableKeyProps) => {
    const spanRef = useRef<HTMLSpanElement | null>(null);

    // THE commit path: read, normalize (single-line + trim — keys must not
    // carry pasted newlines or stray outer whitespace), attempt the rename,
    // and revert on rejection/no-op (React won't repair the foreign text —
    // its rendered child prop did not change).
    const commit = () => {
        const span = spanRef.current;
        if (!span) return;
        const raw = (span.textContent ?? '').replace(/\n/g, '').trim();
        if (raw === name || !onCommit(raw)) span.textContent = name;
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault(); // single-line field — swallow the newline
            commit();
            spanRef.current?.blur();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            // Stage the canonical name, then blur — no onCommit call at all.
            if (spanRef.current) spanRef.current.textContent = name;
            spanRef.current?.blur();
        }
    };

    return (
        // `nodrag`/`nowheel`: clicks place the caret — they never move the
        // card or pan the canvas (the own row around it IS draggable).
        <KeyBox
            ref={spanRef}
            className="nodrag nowheel"
            contentEditable
            suppressContentEditableWarning
            spellCheck={false}
            onBlur={commit}
            onKeyDown={onKeyDown}
        >
            {name}
        </KeyBox>
    );
};

// ── Inline node-title editing ────────────────────────────────────────────────

/**
 * contentEditable editor for the node's TITLE (header name). Identical
 * uncontrolled-while-focused contract as `EditableKey` (React owns only the
 * initial text; blur/Enter commit through ONE path; Escape reverts without
 * calling `onCommit`). A REJECTED rename (`onCommit` false — empty text or
 * unchanged) reverts the field's text to the current name by hand.
 */
const EditableName = ({ name, onCommit }: EditableKeyProps) => {
    const spanRef = useRef<HTMLSpanElement | null>(null);

    // THE commit path: read, normalize (single-line + trim — titles must not
    // carry pasted newlines or stray outer whitespace), attempt the rename,
    // and revert on rejection/no-op (React won't repair the foreign text).
    const commit = () => {
        const span = spanRef.current;
        if (!span) return;
        const raw = (span.textContent ?? '').replace(/\n/g, '').trim();
        if (raw === name || !onCommit(raw)) span.textContent = name;
    };

    const onKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault(); // single-line field — swallow the newline
            commit();
            spanRef.current?.blur();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            // Stage the canonical name, then blur — no onCommit call at all.
            if (spanRef.current) spanRef.current.textContent = name;
            spanRef.current?.blur();
        }
    };

    return (
        // `nodrag`/`nowheel`: the Header is a card drag surface — clicks in
        // the title place the caret, they never move the card.
        <NameBox
            ref={spanRef}
            className="nodrag nowheel"
            contentEditable
            suppressContentEditableWarning
            spellCheck={false}
            onBlur={commit}
            onKeyDown={onKeyDown}
        >
            {name}
        </NameBox>
    );
};

// ── Component ───────────────────────────────────────────────────────────────

export const NexusFlowNode = ({ id, selected, data }: NodeProps<NexusFlowNodeData>) => {
    const { node, resolve, cycleError } = data;

    // Node-level hover drives the "mouse over → reveal unconnected handles"
    // rule (and resizer visibility, and the footer's "+ add value" button).
    // Local state is enough: hover is per-pointer and must not leak through
    // the (shared) tree data.
    const [hovered, setHovered] = useState(false);

    // Re-render trigger for inline value commits: the canvas derives from the
    // nodes ARRAY (unchanged when a tree field mutates), so a local version
    // bump re-renders THIS card with the committed value.
    const [, setEditVersion] = useState(0);

    // Dashboard bridge (no-op when unhosted): CONSUMING the context subscribes
    // this card to provider-value identity changes — `bridge.refresh()` bumps
    // the version and re-renders EVERY card, so a linked-row commit repaints
    // the SOURCE node's card instantly (no hover-for-refresh). `deleteNode`/
    // `removeValue` are the dashboard-owned actions (flow-state pruning).
    const bridge = useNexusCanvasBridge();

    // ── Structural row snapshots (key ADDS / RENAMES) ──────────────────────
    // `data.effective`/`data.valueSources` are adapter-time snapshots: their
    // entry REFERENCES stay live (inline value edits flow through), but their
    // KEY SET cannot follow a live key add/rename. Structural commits carry
    // rebuilt record copies here; null → follow the adapter snapshots as-is.
    const [rowData, setRowData] = useState<{ effective: NexusNodeValues; valueSources: Record<string, NexusNodeId> } | null>(null);
    // Re-seed reset: a fresh adapter pass (new tree reference → new `data`
    // identity) re-reads the tree with the mutations already in it, so any
    // local structural copy built on the OLD snapshot is obsolete. `data`
    // keeps reference identity across position/dimension changes (React Flow
    // spreads the node, preserving `.data`), so this fires only on re-seeds.
    useEffect(() => setRowData(null), [data]);
    const effective = rowData?.effective ?? data.effective;
    const valueSources = rowData?.valueSources ?? data.valueSources;

    // ── Row reorder drag state ─────────────────────────────────────────────
    // `rowOrder`: the display key order AFTER a committed drop (null = follow
    // the effective snapshot's own order). `data.effective` is built at
    // adapter time, so its key ORDER cannot observe the live node.values
    // rewrite — local order state bridges that for this card. The filter
    // guard below drops stale keys and appends new effective keys, keeping a
    // re-seeded snapshot authoritative.
    const [rowOrder, setRowOrder] = useState<Array<string> | null>(null);
    // The currently HELD row key + the live drop target (key + before/after)
    // driving the insertion-line visuals.
    const [dragKey, setDragKey] = useState<string | null>(null);
    const [dropTarget, setDropTarget] = useState<{ key: string; before: boolean } | null>(null);
    // ── Drag-out REMOVAL state ─────────────────────────────────────────────
    // `dragOutside`: the pointer's last known position is off-card → the
    // gesture means REMOVE, not reorder (green insertion bar suppressed,
    // tooltip shown). `dragPointer`: last pointer position (client coords)
    // feeding the tooltip's fixed placement. Both tracked through a
    // document-level `dragover` listener (see the dragKey effect below).
    const [dragOutside, setDragOutside] = useState(false);
    const [dragPointer, setDragPointer] = useState<{ x: number; y: number } | null>(null);
    // The Shell's live rect — the card boundary the drag-out test runs against.
    const shellRef = useRef<HTMLDivElement | null>(null);

    // HANDLE DOMINANCE: the row key whose HTML5 drag is currently ARMED (a
    // mousedown landed on the row outside any connection handle). null → no
    // row is draggable, so a press on a handle can only start a wire drag.
    const [dragArmedKey, setDragArmedKey] = useState<string | null>(null);

    // `#id` dropdown open flag + its anchor element (click-outside closes).
    const [idMenuOpen, setIdMenuOpen] = useState(false);
    const idAnchorRef = useRef<HTMLSpanElement | null>(null);

    // Type-change dropdown: the row key whose badge menu is open (null =
    // closed) + the per-row badge anchor elements (callback-ref map — the
    // click-outside closer needs anchor.contains(target)).
    const [typeMenuKey, setTypeMenuKey] = useState<string | null>(null);
    const badgeAnchorRefs = useRef(new Map<string, HTMLElement>());

    // Live canvas edges — needed to colour a handle as CONNECTED even for
    // wires drawn after the adapter's last re-seed (data carries a snapshot).
    const edges = useEdges();

    // The in-flight wire drag snapshot (null when idle) — drives the
    // "list all possible connections" highlight pass.
    const drag = useNexusConnectionDrag();

    // Handle ids with an attached wire, bucketed per endpoint. Source handles
    // are `out-`-prefixed; target handles are the bare value key. Both sets
    // are id-keyed by the OTHER end's node because an edge's `source`/
    // `target` names the node the handle sits on.
    const { connectedSourceHandles, connectedTargetHandles } = useMemo(() => {
        const sourceHandles = new Set<string>();
        const targetHandles = new Set<string>();
        for (const edge of edges) {
            if (edge.source === id && edge.sourceHandle) sourceHandles.add(edge.sourceHandle);
            if (edge.target === id && edge.targetHandle) targetHandles.add(edge.targetHandle);
        }
        return { connectedSourceHandles: sourceHandles, connectedTargetHandles: targetHandles };
    }, [edges, id]);

    // During a drag, React Flow's strict connection mode only accepts the
    // OPPOSITE handle kind as a drop target, so only that kind participates in
    // the compatibility pass (drag from an out-handle → targets compete, and
    // vice versa).
    const draggingFromSource = drag?.fromHandleType === 'source';
    const draggingFromTarget = drag?.fromHandleType === 'target';

    // Writes an inline value edit back into the LIVE tree node (`data.node`
    // is the tree's own object — the adapter contract). OWN rows mutate the
    // entry in place (reference preserved); an INHERITED row materializes a
    // Java-style override entry on THIS node (carrying the effective entry's
    // type/options, ancestor untouched) — the same rule `nexusFlowConnect`
    // applies to inherited keys. Only non-linked entries reach here (the
    // editable guard), so no link is ever clobbered. `bridge.refresh()`
    // repaints every OTHER card too: a card linking FROM this value shows
    // the wire payload and must follow the edit instantly. The boolean
    // toggle's flips funnel through here too (next widened to booleans) —
    // one write channel per land-target, never a third path.
    //
    // OVERRIDE SNAPSHOT SWAP: the inherited branch ALSO re-points the
    // structural snapshots at the fresh own entry (the same surgery
    // `changeValueType` performs — the effective records hold entry
    // REFERENCES, so without the swap the card keeps rendering the
    // ANCESTOR's entry until the next canvas re-seed. The text editor used
    // to hide that quirk via its uncontrolled DOM; the boolean toggle is
    // render-pure and exposes it). Side effect: the overridden row is an OWN
    // row from here on — attribution, dimming and drag/rename rights follow.
    const commitValue = (valueKey: string, next: string | number | boolean) => {
        const own = node.values[valueKey];
        if (own) {
            own.value = next;
        } else {
            const override = nexusNodeValue({ ...effective[valueKey], value: next });
            node.values[valueKey] = override;
            setRowData({
                effective: { ...effective, [valueKey]: override },
                valueSources: { ...valueSources, [valueKey]: node.id },
            });
        }
        setEditVersion((v) => v + 1);
        bridge.refresh();
    };

    // LINKED-row commit: writes into the TERMINAL SOURCE entry — the ORIGINAL
    // node value the wire actually carries (`resolution.entry` IS the source
    // node's live entry). The linking node's own entry is deliberately NEVER
    // touched: it stays a pure `{ link }` reference (value undefined), so the
    // row keeps displaying the wire value. `bridge.refresh()` is THE fix for
    // the source-card refresh lag: the mutation lives on ANOTHER node's entry,
    // which only the source card displays — the version bump repaints it now.
    const commitLinkedValue = (resolution: NexusFlowLinkResolution, next: string | number | boolean) => {
        resolution.entry.value = next;
        setEditVersion((v) => v + 1);
        bridge.refresh();
    };

    // BYPASS eye click (header, next to the title): flips `meta.bypassed` on
    // the live tree node — first-class data riding tree.json() saves. The
    // bridge refresh is REQUIRED: every card resolving THROUGH this node
    // re-routes (or un-routes) its resolution view on the flip, and only the
    // version bump repaints those siblings. The local bump repaints THIS
    // card dimmed/undimmed immediately.
    const toggleBypass = (event: React.MouseEvent) => {
        // The Header is a card drag surface — the eye is a button gesture,
        // never a drag start (its `nodrag` class is the other half).
        event.stopPropagation();
        setNexusNodeBypassed(node, !isNexusNodeBypassed(node));
        setEditVersion((v) => v + 1);
        bridge.refresh();
    };

    // VALUE TYPE CHANGE (badge dropdown commit). The value is COERCED
    // deterministically (`nexusCoerceValueForType`) from the value the row
    // DISPLAYS (the resolved source's value on linked rows, so a broken wire
    // lands on exactly the text the user was looking at).
    //
    // NO CROSS-NODE PROPAGATION: the change NEVER writes into the linked
    // TERMINAL source entry (the old behavior silently retargeted ANOTHER
    // node's value). The write is always LOCAL: OWN entries mutate in place
    // (reference preserved — `data.effective` shares it, so the card sees the
    // new type/badge instantly); INHERITED rows materialize a Java-style
    // override on THIS node (the effective entry's fields — `link` included —
    // ride along) AND the structural snapshot is re-pointed at the new own
    // entry (the effective records hold entry REFERENCES — without the swap
    // the row would keep rendering the ancestor's object until the next
    // canvas re-seed).
    //
    // LINK BREAKING: a LINKED row's wire survives only while it stays
    // type-compatible. The wire's payload type is the resolved TERMINAL
    // entry's declared type (what the badge displays); when the picked type
    // no longer accepts it (`nexusFlowTypesCompatible`), the row's own link
    // is nulled — the row becomes a plain local entry (string↔string
    // retargeted to number breaks). EXCEPTION: 'eval' AND 'any' are the
    // universal wildcards, so wires to/from them keep their wire on ANY
    // retarget (eval-eval works; number-eval works too) — the new local type
    // then rides as the fallback declaration under the still-flowing wire.
    //
    // `options` are dropped when converting AWAY from select: they only mean
    // anything to a select (and their presence makes nexusNodeValue imply
    // 'select' on any future normalization). The bridge's `retypeValue` runs
    // the tree-wide half: OTHER nodes' consumer wires FROM this value break
    // the same way (plus canvas edge pruning).
    const changeValueType = (
        key: string,
        shown: NexusNodeValue,
        linked: NexusFlowLinkResolution | null,
        next: NexusValueType,
    ) => {
        setTypeMenuKey(null);
        // Picking the row's EFFECTIVE type is a no-op — `nexusValueTypeOf`
        // folds an undeclared type into 'any', so re-picking 'any' on an
        // untyped row closes the menu without writing anything.
        if (nexusValueTypeOf(shown) === next) return;
        const coerced = nexusCoerceValueForType(shown.value, next, shown);
        // The wire survives only when the terminal's payload type accepts the
        // new local type; dangling/cyclic links (no resolution) have no
        // payload type to compare — they never break here.
        const breakLink = linked !== null && !nexusFlowTypesCompatible(linked.entry.type, next);
        const own = node.values[key];
        if (own) {
            own.type = next;
            own.value = coerced;
            if (next !== 'select') delete own.options;
            if (breakLink) own.link = null;
        } else {
            // INHERITED row → override on this node; a broken inherited link
            // is nulled on the override, never on the ancestor.
            const carried: NexusNodeValue = { ...(effective[key] as NexusNodeValue), type: next, value: coerced };
            if (next !== 'select') delete carried.options;
            if (breakLink) carried.link = null;
            const override = nexusNodeValue(carried);
            node.values[key] = override;
            setRowData({
                effective: { ...effective, [key]: override },
                valueSources: { ...valueSources, [key]: node.id },
            });
        }
        setEditVersion((v) => v + 1);
        // Tree-wide half (dashboard): consumer wires FROM this value whose
        // declared types no longer match break too, with edge pruning. The
        // no-op default keeps unhosted cards local-only.
        bridge.retypeValue(`${node.id}`, key, next);
        bridge.refresh(); // a type change can flip wire compatibility + other cards' badges
    };

    // NODE TITLE rename (EditableName's commit). Writes `node.name` on the
    // live tree node (a first-class field — rides `tree.json()` saves);
    // empty/unchanged names are rejected (the field reverts). The local
    // version bump re-renders this card, which also re-evaluates the WIDTH
    // restriction (the title is a width input of `nexusNodeRequiredWidth`).
    const renameNode = (nextRaw: string): boolean => {
        const next = nextRaw.replace(/\n/g, '').trim();
        if (next === '' || next === node.name) return false;
        node.name = next;
        setEditVersion((v) => v + 1);
        bridge.refresh(); // a renamed node can rename another card's dangling ref text
        return true;
    };

    // `#id` menu → Delete: the FLOW state belongs to the dashboard (nodes
    // array, edges array), so removal is delegated through the bridge. The
    // card's own teardown is React's job (the node vanishes from `nodes`).
    const deleteThisNode = (event: React.MouseEvent) => {
        // The Header is a card drag surface — a menu click must not begin a
        // card drag (the anchor's `nodrag` class is the other half).
        event.stopPropagation();
        setIdMenuOpen(false);
        bridge.deleteNode(id);
    };

    // KEY RENAME (own rows — EditableKey renders only for those). Rebuilds
    // the LIVE tree node's values order-preservingly with the key renamed
    // (`nexusRenameKey`; first-class tree data → rides tree.json()) and
    // mirrors the surgery into the structural snapshots (rowData) so the
    // card renders the new key immediately. CONFLICT RULE: the new name must
    // not collide with any OTHER effective key (own OR inherited — an
    // accidental shadow would silently flip the row's semantics), and must
    // not be empty; violations return false so the field reverts. Wires of
    // OTHER cards anchored at the old handle id re-anchor on the next canvas
    // re-seed — the link data rides the carried entry, so nothing is lost.
    const renameValueKey = (oldKey: string, nextRaw: string): boolean => {
        const next = nextRaw.replace(/\n/g, '').trim();
        if (next === oldKey || next === '' || next in effective || !(oldKey in node.values)) return false;
        node.values = nexusRenameKey(node.values, oldKey, next);
        setRowData({
            effective: nexusRenameKey(effective, oldKey, next),
            valueSources: nexusRenameKey(valueSources, oldKey, next),
        });
        // A committed drop order (`rowOrder`) names keys too — rename it in
        // place so the moved row is not silently re-anchored to the end by
        // the displayKeys staleness filter.
        if (rowOrder) setRowOrder(rowOrder.map((k) => (k === oldKey ? next : k)));
        setEditVersion((v) => v + 1);
        bridge.refresh(); // a renamed key can dangle another card's wire reference
        return true;
    };

    // The footer "+" — APPENDS a fresh value under an auto-generated
    // non-conflicting key ('value', 'value_2', ...). Empty string typed
    // 'string' (so the new row is immediately editable/renamable). The write
    // hits the live tree node; the structural snapshots get the same append
    // (own rows layer at the END of effective, so plain assignment order
    // matches the adapter's lineage layering).
    const addValue = (event: React.MouseEvent) => {
        // The footer is one of the card's drag surfaces — the click must not
        // begin a card drag (the button's `nodrag` class is the other half).
        event.stopPropagation();
        const key = nexusNewValueKey(Object.keys(effective));
        const entry = nexusNodeValue({ value: '', type: 'string' });
        node.values[key] = entry;
        setRowData({
            effective: { ...effective, [key]: entry },
            valueSources: { ...valueSources, [key]: node.id },
        });
        setEditVersion((v) => v + 1);
        // Grow-on-demand: the appended row raises the card's content floor.
        // A wrapper RESIZE-PINNED below the new floor would leave the row
        // outside the card boundary (the resizer's minHeight only constrains
        // FUTURE gestures), so the dashboard is asked to grow it
        // (auto-height wrappers follow content on their own and no-op).
        bridge.ensureHeight(id, nexusNodeContentHeight(Object.keys(effective).length + 1));
        bridge.refresh();
    };

    // DRAG-OUT value removal commit. The OWN entry is deleted directly on the
    // live tree node (`delete` — the same write-back channel every edit uses,
    // so unhosted cards still remove: `nexusFlowRemoveValue`'s return value
    // proves nothing for them and the unplug is dashboard-level). The bridge
    // call lets the DASHBOARD sweep inbound wires (`nexusFlowRemoveValue` —
    // tolerant of the already-deleted key) and prune the canvas edges. What
    // remains card-local is the STRUCTURAL SNAPSHOT: the adapter-time
    // `data.effective` still holds the removed key — and worse, a removed own
    // key may have SHADOWED an ancestor key that must now re-surface — so the
    // effective view is REBUILT through `nexusFlowEffectiveValues` (the exact
    // layering the adapter runs), never by mere key deletion.
    const removeOwnValue = (key: string) => {
        if (!(key in node.values)) return;
        delete node.values[key]; // direct write-back (rides tree.json())
        bridge.removeValue(`${node.id}`, key); // dashboard: unplug wires + edge pruning + refresh
        const rebuilt = nexusFlowEffectiveValues(node, resolve);
        setRowData({ effective: rebuilt.effective, valueSources: rebuilt.valueSources });
        // A committed drop order names keys too — drop the dead key so the
        // displayKeys staleness filter never re-appends it at the end.
        if (rowOrder) setRowOrder(rowOrder.filter((k) => k !== key));
        setEditVersion((v) => v + 1);
    };

    // Display keys: local drop order when present, else the adapter snapshot
    // order — spliced defensively so stale/extra keys can never break render
    // (drops missing effects, appends new ones at the end).
    const effectiveKeys = Object.keys(effective);
    const displayKeys = rowOrder
        ? [...rowOrder.filter((k) => k in effective), ...effectiveKeys.filter((k) => !rowOrder.includes(k))]
        : effectiveKeys;

    // ── Handle re-measure on row-layout changes ────────────────────────────
    // React Flow measures each handle's pixel position into the node's
    // internal `handleBounds` ONLY at mount and via NodeRenderer's
    // ResizeObserver on wrapper DIMENSION changes (@reactflow/core/dist/esm/
    // index.js — `updateNodeDimensions`). A row REORDER moves every Handle
    // DOM element vertically with the wrapper size unchanged, so neither
    // trigger fires and edges keep anchoring at the rows' STALE positions.
    // `updateNodeInternals` forces a re-scan (its rAF deferral lands after
    // this effect's DOM commit, so the new row order is what gets measured).
    //
    // The dependency is the display key ORDER as a string (displayKeys is a
    // freshly-computed array every render — depending on the array would
    // re-measure on EVERY render; the joined signature changes exactly when
    // the row layout changes: reorder AND row add/remove alike). '\u001F'
    // (unit separator) is the join glue: it cannot collide with value keys,
    // which never contain control characters in practice.
    const updateNodeInternals = useUpdateNodeInternals();
    const handleLayoutSignature = displayKeys.join('\u001F');
    useEffect(() => {
        updateNodeInternals(id);
    }, [id, handleLayoutSignature, updateNodeInternals]);

    // ── Row drag handlers ──────────────────────────────────────────────────
    // One HTML5 drag at a time, card-local (state dies with the card — two
    // cards never interact). Only OWN rows participate in either role; the
    // guard in startRowDrag ignores inherited rows, and inherited rows get no
    // drag props at all.

    // ── Drag-out tracking (document-level, active only during a row drag) ──
    // The card boundary test CANNOT live on the rows' own dragover handlers:
    // they only fire while the pointer is ON a row. This listener observes
    // EVERY drag move, classifies inside/outside against the Shell's live
    // rect, and (a) clears the drop target off-card (no green insertion bar
    // for a removal gesture), (b) feeds the removal tooltip's pointer
    // position, (c) preventDefaults off-card moves so the browser treats "let
    // go out here" as a legitimate drop end (dragend follows reliably).
    useEffect(() => {
        if (dragKey === null) return;
        const shell = shellRef.current;
        if (!shell) return;
        const onDragOver = (event: DragEvent) => {
            const rect = shell.getBoundingClientRect();
            const outside =
                event.clientX < rect.left ||
                event.clientX > rect.right ||
                event.clientY < rect.top ||
                event.clientY > rect.bottom;
            setDragPointer({ x: event.clientX, y: event.clientY });
            setDragOutside(outside);
            if (outside) {
                setDropTarget(null);
                event.preventDefault();
            }
        };
        document.addEventListener('dragover', onDragOver);
        return () => document.removeEventListener('dragover', onDragOver);
    }, [dragKey]);

    // Click-outside / Escape closes the `#id` menu (open state only). The
    // anchor CONTAINS both the badge and the menu, so menu clicks (Delete)
    // never trigger the closer first. CAPTURE phase, not bubble: React Flow's
    // d3-zoom (pane panning) calls `stopImmediatePropagation()` on pane
    // mousedowns, so a bubble-phase document listener never observes canvas
    // clicks — the menu used to stay open until `#id` was clicked again.
    // Capture descends BEFORE any pane listener can halt propagation. The
    // badge's own onClick toggle is unaffected: the capture handler sees the
    // mousedown inside the anchor and skips, then the click toggles.
    useEffect(() => {
        if (!idMenuOpen) return;
        const onPointerDown = (event: MouseEvent) => {
            const anchor = idAnchorRef.current;
            if (anchor && event.target instanceof Node && anchor.contains(event.target)) return;
            setIdMenuOpen(false);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIdMenuOpen(false);
        };
        document.addEventListener('mousedown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [idMenuOpen]);

    // Click-outside / Escape closes the type-change badge menu (open row
    // only). Same capture-phase rule as the `#id` closer above; the anchor
    // map holds the OPEN row's badge span (badge + menu inside), so picks and
    // re-clicks on the badge never trip the closer.
    useEffect(() => {
        if (typeMenuKey === null) return;
        const onPointerDown = (event: MouseEvent) => {
            const anchor = badgeAnchorRefs.current.get(typeMenuKey);
            if (anchor && event.target instanceof Node && anchor.contains(event.target)) return;
            setTypeMenuKey(null);
        };
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setTypeMenuKey(null);
        };
        document.addEventListener('mousedown', onPointerDown, true);
        document.addEventListener('keydown', onKeyDown);
        return () => {
            document.removeEventListener('mousedown', onPointerDown, true);
            document.removeEventListener('keydown', onKeyDown);
        };
    }, [typeMenuKey]);

    // DRAG ARMING (handle dominance): a mousedown on an own row arms its
    // HTML5 drag — UNLESS the press began on a connection handle (the
    // browser's native dnd ignores reactflow's stopPropagation, so without
    // this a wire-linking press ALSO started a row ghost-drag). A
    // handle-press explicitly disarms (it may follow a row-press on the same
    // row); mouseup and dragend always disarm. React flushes these discrete
    // event updates before the browser's dragstart decision, so the
    // `draggable` attribute the browser consults is always current.
    const armRowDrag = (key: string) => (event: React.MouseEvent) => {
        if ((event.target as HTMLElement).closest('.react-flow__handle')) {
            setDragArmedKey(null);
            return;
        }
        setDragArmedKey(key);
    };

    const startRowDrag = (key: string) => (event: React.DragEvent) => {
        if (!node.values[key]) return; // inherited rows are not reorderable
        event.dataTransfer.effectAllowed = 'move';
        // Required for Firefox + gives OS tooling a readable payload.
        event.dataTransfer.setData('text/plain', key);
        // Fresh gesture — reset both roles (reorder AND removal tracking).
        setDropTarget(null);
        setDragOutside(false);
        setDragPointer(null);
        setDragKey(key);
    };

    // Tracks the hovered target row and its half (before/after its midline)
    // — and, critically, preventDefaults so the browser ALLOWS the drop.
    const overRow = (key: string) => (event: React.DragEvent) => {
        if (!dragKey || !node.values[key]) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        setDropTarget({ key, before: event.clientY < rect.top + rect.height / 2 });
    };

    // THE reorder commit: rewrite node.values with the dragged key spliced to
    // the drop position (first-class tree data — it serializes through
    // tree.json()), mirror the order into local display state, and re-render.
    // nexusReorderValues is a no-op for degenerate drops (key === target).
    // The moved rows' wires are re-anchored by the `handleLayoutSignature`
    // effect above (React Flow must re-measure the handles at their new
    // positions — the reorder itself triggers none of its own).
    // NOTE: `dragKey` is deliberately NOT cleared here — `dragend` ALWAYS
    // follows `drop`, and the removal commit there still needs the key (a
    // drop with no armed target must NOT kill the drag-out tracking early).
    const dropRow = (targetKey: string) => (event: React.DragEvent) => {
        event.preventDefault();
        // `before` is read from the LAST dragover measurement on THIS row —
        // tracking it there keeps the drop math off the drop event (whose
        // coordinates lag the final hover position in some browsers).
        if (dragKey && node.values[dragKey] && dropTarget && dropTarget.key === targetKey) {
            node.values = nexusReorderValues(node.values, dragKey, targetKey, dropTarget.before);
            // Display order is spliced within the FULL effective key list —
            // NOT node.values keys — so inherited rows keep their interleaved
            // positions around the moved own row.
            setRowOrder(nexusReorderKeys(displayKeys, dragKey, targetKey, dropTarget.before));
            setEditVersion((v) => v + 1);
        }
        setDropTarget(null);
    };

    // Drag ended (dropped anywhere, or aborted): an OFF-CARD end is the
    // REMOVAL commit — "drag a value outside of the node" means "remove that
    // value" (the document listener classified the last pointer position).
    // KNOWN PoC LIMITATION: Escape-aborting while pointing off-card also
    // lands here (dragend cannot distinguish an aborted drag from an
    // accepted outside drop) — removal is destructive but tree-undoable via
    // a fresh value add.
    const endRowDrag = () => {
        if (dragKey && dragOutside && node.values[dragKey]) removeOwnValue(dragKey);
        setDragKey(null);
        setDropTarget(null);
        setDragOutside(false);
        setDragPointer(null);
        setDragArmedKey(null); // the gesture is over — the row disarms
    };

    // Per-node content floor for the resizer — the card can grow taller but
    // NEVER shorter than header + every effective value row + footer, so no
    // resize gesture can hide a value. Derived live from the row count (a
    // node with more inherited rows is held proportionally taller).
    const rowCount = Object.keys(effective).length;

    // The node's BYPASS state (`meta.bypassed`) — read fresh every render so
    // the eye/Shell dimming follows every flip committed through
    // `toggleBypass` (and any out-of-band tree write after a bridge bump).
    const bypassed = isNexusNodeBypassed(node);

    // ── Per-row render data (shared by the WIDTH calc and the JSX) ─────────
    // Every entry/shown/preview/badge derivation lives here ONCE: the width
    // restriction needs the exact display texts (full, untruncated) and the
    // JSX needs the same resolved pieces — computing them twice would risk
    // silent divergence. Drag-dependent visuals (connected/compatible/
    // visible) stay in the JSX map below; they cost no width.
    const rowsData = displayKeys.map((key) => {
        const entry = effective[key];
        const source = valueSources[key];
        const inherited = source !== undefined && `${source}` !== `${node.id}`;
        const sourceHandleId = `${NEXUS_FLOW_SOURCE_HANDLE_PREFIX}${key}`;

        // LINK RESOLUTION: the row's wire is followed to the TERMINAL entry of
        // its link chain (the value actually flowing over the wire) — resolved
        // through the adapter's live-lookup snapshot. `linked` is null for
        // unlinked entries AND for dangling/cyclic links (nothing to resolve
        // to — those stay read-only ref text).
        const linked = nexusFlowResolveLink(entry, resolve);
        // DECLARATION PRECEDENCE (LINKED ROWS above): a linked row whose OWN
        // type is `eval` does NOT mirror — it shows/edits its OWN script and
        // the wire feeds that script's `input`. EVERY other linked row (any
        // non-eval kind, whether or not it carries a fallback type) MIRRORS
        // the resolved source. `mirror` is the single switch the value cell +
        // badge + commit routing below all branch on.
        const mirror = linked !== null && entry.type !== 'eval';
        // The entry whose value/type/options the row DISPLAYS (and the value
        // editor commits against): the resolved source terminal for MIRROR
        // rows, the row's OWN entry for eval-declared + unlinked rows.
        const shown = mirror ? linked.entry : entry;
        // THE link to render as '← id:key' ref text: only a DANGLING link that
        // the row does not override with its own eval declaration — a resolvable
        // wire has a value (mirror/eval) and an unlinked row has no wire. A
        // non-eval dangling row falls back to the ref (matches the pre-change
        // behavior); a dangling EVAL row keeps its own script instead.
        const refLink = isNexusNodeLink(entry.link) && linked === null && entry.type !== 'eval' ? entry.link : null;

        // MULTI-INPUT: a `links`-carrying (array) entry previews its
        // COLLECTED wire values — takes precedence over the scalar preview.
        // BOOLEAN rows preview the TOGGLE's exact text (`[✓] true` /
        // `[ ] false` — the switch and the width budget must measure the
        // same string, hence shared `toggleTextOf`).
        const multiPreview = multiPreviewOf(entry, resolve);
        const previewText = multiPreview ?? (shown.type === 'boolean' ? toggleTextOf(shown) : previewOf(shown, refLink));
        // Badge text: the displayed entry's EFFECTIVE type — an UNDECLARED
        // one reads 'any' (every value has a type: `nexusValueTypeOf`);
        // array-typed rows read '[]'. A MIRROR row shows the SOURCE's kind;
        // an eval-declared row keeps its OWN 'eval'.
        const badgeText = Array.isArray(entry.value) || multiPreview !== null ? '[]' : nexusValueTypeOf(shown);

        // TYPE CHANGING: the badge opens its type-change dropdown for EVERY
        // non-collector row — every value has a type ('any' when undeclared),
        // so there is always a kind to pick from the dropdown: a TYPED row
        // RETARGETS, an UNDECLARED row DECLARES the picked kind locally (the
        // row stops mirroring; the new local type rides as the fallback
        // declaration); collector ('[]') rows are array-shaped by
        // construction (their scalar kind is meaningless).
        const typeChangeable = !Array.isArray(entry.value) && multiPreview === null;

        // WIRE PAYLOAD TYPE of this row as the SOURCE end of a wire (`nexusFlow-
        // WireType`): a mirror row is judged by its resolved terminal's
        // declared kind — the type its badge displays — never its own
        // undeclared link-only wildcard. Drives `sourceCompatible` below when
        // a drag FROM a target handle offers this row as the NEW source end
        // (the dragged input's declared type stays the accepting end).
        const wireType = nexusFlowWireType(entry, resolve);

        return { key, entry, source, inherited, sourceHandleId, linked, mirror, shown, refLink, multiPreview, previewText, badgeText, typeChangeable, wireType };
    });

    // ── WIDTH restriction ──────────────────────────────────────────────────
    // The card may not shrink below the width its title and value rows
    // require: measure the LARGEST content cost (header vs widest row) and
    // floor it at the global grabbable minimum. Recomputed every render —
    // title renames, key renames, adds/removals and live value edits all
    // change the budget (monospace advance widths, no DOM measuring).
    const minWidth = Math.max(
        NEXUS_FLOW_NODE_MIN_WIDTH,
        nexusNodeRequiredWidth(
            {
                name: node.name,
                idBadge: `#${node.id}`,
                // The bypass eye is PERMANENT header chrome next to the title
                // — the clamp must budget its advance (plus its cluster gap)
                // or the header could clamp narrower than its real content.
                // It is a fixed-size EyeIcon now, so the budget is its pixel
                // edge (`controlPx`), not a text advance.
                controlPx: NEXUS_BYPASS_EYE_SIZE,
                extras: [
                    ...(cycleError ? ['⟳ cycle'] : []),
                    ...(node.type !== NEXUS_NODE_TYPE_CUSTOM ? [`extends ${node.type}`] : []),
                ],
            },
            rowsData.map((row) => ({
                key: row.key,
                badge: row.badgeText,
                preview: row.previewText,
                attribution: row.inherited ? `from #${row.source}` : undefined,
            })),
        ),
    );

    return (
        // Hover events live on the Shell (the whole card); the handles hang
        // outside its bounds but inside the wrapper, so moving onto a handle
        // still counts as hovering the node (mouseenter does not re-fire).
        // The ref bounds the drag-out REMOVAL gesture (document listener).
        // `bypassed` DIMS the whole card — the node does no work while its
        // input is passed straight through to its outputs.
        <Shell
            ref={shellRef}
            bypassed={bypassed}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
        >
            {/* Resizable card: visible on hover or selection. minWidth is the
                content REQUIRED width (nexusNodeRequiredWidth floored at the
                global minimum) — resizing narrower than the title/rows need
                is rejected, so values never get squeezed into untruncated
                oblivion; minHeight is the FULL content height
                (nexusNodeContentHeight), so every value row always stays
                visible. No max bounds (untyped entries auto-height). The
                wrapper carries the actual size (node.style), so NO width/
                height props here — only EMITTED dimension changes. */}
            <NodeResizer
                isVisible={hovered || selected}
                minWidth={minWidth}
                minHeight={nexusNodeContentHeight(rowCount)}
            />
            {/* Header is pure identity display — NO handle here: a connector on
                `#id` would wire onto the node itself, but only values connect.
                LEFT cluster: the editable title with the BYPASS EYE glued right
                next to it (click flips `meta.bypassed` — the node then passes
                its input link through to its outputs). RIGHT cluster: ancestry/
                cycle badges + the clickable `#id` badge toggling the node menu. */}
            <Header>
                <HeaderLeft>
                    <EditableName name={node.name} onCommit={renameNode} />
                    <BypassEye
                        role="button"
                        aria-pressed={bypassed}
                        bypassed={bypassed}
                        className="nodrag"
                        title={
                            bypassed
                                ? 'Node bypassed — outputs pass the input link through (click to re-enable)'
                                : 'Bypass node — outputs pass the input link through'
                        }
                        onClick={toggleBypass}
                    >
                        <EyeIcon size={NEXUS_BYPASS_EYE_SIZE} />
                    </BypassEye>
                </HeaderLeft>
                <HeaderRight>
                    {cycleError && <CycleBadge>⟳ cycle</CycleBadge>}
                    {node.type !== NEXUS_NODE_TYPE_CUSTOM && <ExtendsBadge>extends {node.type}</ExtendsBadge>}
                    {/* `#id` menu anchor: click the badge to toggle; the menu
                        hangs below, right-aligned. `nodrag` — a click here is
                        a menu gesture, never a card drag. */}
                    <IdAnchor ref={idAnchorRef} className="nodrag">
                        <IdBadge title="Node actions" onClick={() => setIdMenuOpen((open) => !open)}>
                            #{node.id}
                        </IdBadge>
                        {idMenuOpen && (
                            <NodeMenu>
                                <NodeMenuItem danger onClick={deleteThisNode}>
                                    Delete
                                </NodeMenuItem>
                            </NodeMenu>
                        )}
                    </IdAnchor>
                </HeaderRight>
            </Header>
            {/* Rows render the EFFECTIVE (inherited) values — every effective key
                is a connectible slot in BOTH directions on this node, attribution
                dimmed when the entry comes from an ancestor (`from #id`).
                OWN rows are draggable for reordering (nodrag so the gesture
                never starts a card drag; the header/footer stay the card's
                drag surfaces); INHERITED rows are fixed — their order belongs
                to the ancestor. Row order comes from displayKeys (local drop
                state bridging the adapter-time effective snapshot). Dragging
                an own row OUTSIDE the card removes the value (dragOut state
                drives the tooltip + suppresses the insertion bar). */}
            <Body>
            {rowsData.map(({ key, entry, source, inherited, sourceHandleId, linked, mirror, shown, multiPreview, previewText, badgeText, typeChangeable, wireType }) => {
                // CONNECTED state per end: is there a wire on this row's
                // target handle (left) / source handle (right)?
                const targetConnected = connectedTargetHandles.has(key);
                const sourceConnected = connectedSourceHandles.has(sourceHandleId);

                // COMPATIBLE state per end: only while a drag is in flight and
                // only for the drop-target kind. Type rule (`nexusFlowTypes-
                // Compatible`): typed↔typed must match, untyped (≡ 'any'),
                // 'any' and 'eval' ends connect to
                // anything; same-node rows stay listed (self-links are legal
                // in the data model). Array collectors are untyped → any wire.
                // END ASYMMETRY (one rule, both directions of a wire): the
                // SOURCE end of a wire is judged by the wire's PAYLOAD type
                // (`wireType` — a mirror/relay row reads its terminal's
                // declared kind, its own undeclared link-only type would make
                // a chained string wire a wildcard); the TARGET end keeps its
                // row's DECLARED acceptance type (`entry.type`).
                const targetCompatible =
                    draggingFromSource && nexusFlowTypesCompatible(drag?.valueType, entry.type);
                const sourceCompatible =
                    draggingFromTarget && nexusFlowTypesCompatible(wireType, drag?.valueType);

                // Visibility rule: a handle shows when it is connected, the
                // mouse is over the card, or an in-flight drag lists it as a
                // possible connection. Incompatible handles of the drop-target
                // kind hide during a drag; the OTHER kind simply follows the
                // default (non-drag) rule — it can never receive this drop.
                const targetVisible = targetConnected || (drag ? targetCompatible : hovered);
                const sourceVisible = sourceConnected || (drag ? sourceCompatible : hovered);

                return (
                    <Row
                        key={key}
                        dim={inherited}
                        dragging={dragKey === key}
                        // The green insertion bar is REMOVAL-SUPPRESSED: an
                        // off-card pointer carries no drop target at all (the
                        // document listener cleared it), so no bar can show
                        // while the gesture means "remove this value".
                        dropSide={dropTarget?.key === key ? (dropTarget.before ? 'before' : 'after') : undefined}
                        className={inherited ? undefined : 'nodrag'}
                        // HANDLE DOMINANCE: the row's HTML5 drag is ARMED by a
                        // non-handle mousedown (armRowDrag), never statically —
                        // a press on a connection handle starts a wire drag
                        // ONLY (the browser's native dnd cannot be vetoed from
                        // the handle, so the row stays undraggable for it).
                        draggable={inherited ? undefined : dragArmedKey === key}
                        onMouseDown={inherited ? undefined : armRowDrag(key)}
                        onMouseUp={inherited ? undefined : () => setDragArmedKey(null)}
                        onDragStart={inherited ? undefined : startRowDrag(key)}
                        onDragOver={inherited ? undefined : overRow(key)}
                        onDrop={inherited ? undefined : dropRow(key)}
                        onDragEnd={inherited ? undefined : endRowDrag}
                    >
                        {/* TO: inbound handle id = value key (matches edge
                            targetHandle). NO inline offset: the default reactflow
                            CSS (top:50% + translateY(-50%) inside the relative
                            Row) centers the dot exactly on this row, keeping the
                            measured drop-bounds identical to the visible dot so
                            EVERY value accepts wires reliably. Multi-input (`[]`)
                            rows reuse the SAME single handle — many wires may
                            land on it (edge ids disambiguate by source). */}
                        <FlowHandle
                            type="target"
                            position={Position.Left}
                            id={key}
                            hidden={!targetVisible}
                            hot={!!targetCompatible}
                        />
                        {/* Label cluster on the LEFT: key + type badge as ONE
                            unit ("label  type") — the badge belongs next to the
                            label itself, not floating in a space-between gap.
                            OWN rows get the rename editor (EditableKey — the
                            commit enforces the no-name-conflict rule);
                            INHERITED keys stay static (the name belongs to
                            the ancestor). The badge shows the DISPLAYED
                            entry's EFFECTIVE type (`nexusValueTypeOf` — an
                            undeclared type reads 'any', so every value has a
                            type): the wire's actual payload type for resolved
                            linked rows — or '[]' for collectors.
                            EVERY non-collector badge is clickable: it opens
                            the type-change dropdown (see VALUE TYPE
                            CHANGING in the docstring; the anchor holds the
                            menu and feeds the click-outside closer's ref map).
                            `nodrag` on the anchor: on INHERITED rows the row
                            itself is a card-drag surface, and a menu click
                            must never start one. */}
                        <KeyCluster>
                            {inherited ? (
                                <Key>{key}</Key>
                            ) : (
                                <EditableKey name={key} onCommit={(next) => renameValueKey(key, next)} />
                            )}
                            <BadgeAnchor
                                ref={(el: HTMLSpanElement | null) => {
                                    if (el) badgeAnchorRefs.current.set(key, el);
                                    else badgeAnchorRefs.current.delete(key);
                                }}
                                className="nodrag"
                            >
<TypeBadge
                                     clickable={typeChangeable}
                                     title={typeChangeable ? 'Change value type' : undefined}
                                     onClick={typeChangeable ? () => setTypeMenuKey((open) => (open === key ? null : key)) : undefined}
                                 >
                                     {badgeText}
                                 </TypeBadge>
                                 {typeMenuKey === key && typeChangeable && (
                                     // The row's EFFECTIVE type is check-marked
                                     // (an undeclared one reads 'any'); picking
                                     // it is a no-op close (changeValueType's
                                     // `nexusValueTypeOf` guard).
                                     <TypeMenu>
                                         {nexusValueTypeChoices(shown).map((choice) => (
                                             <NodeMenuItem
                                                 key={choice}
                                                 onClick={(event) => {
                                                     event.stopPropagation(); // a menu pick is not a row gesture
                                                     changeValueType(key, shown, linked, choice);
                                                 }}
                                             >
                                                 {nexusValueTypeOf(shown) === choice ? `✓ ${choice}` : choice}
                                             </NodeMenuItem>
                                         ))}
                                    </TypeMenu>
                                )}
                            </BadgeAnchor>
                        </KeyCluster>
                        {/* Value cell: BOOLEAN rows get the click-toggle (one
                            click flips true/false), number/string/eval/select
                            rows edit directly (type text; eval is the raw
                            script source; select autosuggests). WHERE A MIRROR
                            ROW's commit lands is the row's OWN `mirror` switch
                            (DECLARATION PRECEDENCE above), NOT simply "has a
                            wire": MIRROR rows edit the resolved terminal
                            source entry (commitLinkedValue — the ORIGINAL
                            source node's value); an EVAL-declared row edits its
                            OWN entry (commitValue — the source node stays
                            untouched, the wire is its `input`), as do unlinked
                            rows. Collector rows stay read-only JSON previews.
                            The cell FLEXES to the card width (see WIDTH).

                            MIRROR's commit routing re-checks `linked !== null`
                            INSIDE each onCommit callback: TypeScript's
                            aliased-condition narrowing (mirror ⇒ linked !==
                            null, declaration above) does not carry into these
                            closures, so a bare `mirror` would leave `linked`
                            widened to `NexusFlowLinkResolution | null` at the
                            commitLinkedValue call (TS2345). `mirror` already
                            implies the resolution exists, so the added check
                            never changes which branch runs. */}
                        {shown.type === 'boolean' && multiPreview === null ? (
                            <BooleanToggle
                                entry={shown}
                                onCommit={(next) => (mirror && linked !== null ? commitLinkedValue(linked, next) : commitValue(key, next))}
                            />
                        ) : isEditableEntry(shown) ? (
                            <EditablePreview
                                entry={shown}
                                onCommit={mirror && linked !== null ? (next) => commitLinkedValue(linked, next) : (next) => commitValue(key, next)}
                            />
                        ) : (
                            <Preview title={shown.options?.join(', ')}>{previewText}</Preview>
                        )}
                        {inherited && <SourceBadge>from #{source}</SourceBadge>}
                        {/* FROM: outbound handle id = `out-` + value key (matches
                            edge sourceHandle) — same auto-centering as above. */}
                        <FlowHandle
                            type="source"
                            position={Position.Right}
                            id={sourceHandleId}
                            hidden={!sourceVisible}
                            hot={!!sourceCompatible}
                        />
                    </Row>
                );
            })}
            </Body>
            {/* Footer bar on EVERY node — the card's bottom identity strip
                (and its visible bottom edge once rows collapse above it).
                Left: the node's BARE kind (`type` — 'custom' for roots, the
                parent id for subnodes, mirroring the Header's `extends`
                badge; no 'kind:' prefix). RIGHT: the hover-only "+" adding
                a fresh value (the kind is its only other child, so
                `space-between` pins it flush right). NO value count — the
                "N values" readout was pure noise (the rows ARE the count). */}
            <Footer>
                <span>{node.type}</span>
                {hovered && (
                    <AddValueButton className="nodrag" title="Add value" onClick={addValue}>
                        +
                    </AddValueButton>
                )}
            </Footer>
            {/* DRAG-OUT tooltip: while an own row is dragged with the pointer
                OFF the card, this cursor-following hint announces the removal
                (the green insertion bar is suppressed in the same state).
                Fixed-positioned at the last tracked pointer + a small offset
                so it never covers the drop point. */}
            {dragKey && dragOutside && dragPointer && (
                <RemoveTooltip x={`${dragPointer.x + 12}px`} y={`${dragPointer.y + 14}px`}>
                    Remove value '{dragKey}'
                </RemoveTooltip>
            )}
        </Shell>
    );
};
