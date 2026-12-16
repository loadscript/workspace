/**
 * NexusDashboard GRAB-EXISTING-WIRE tests (relink / unlink by drag).
 *
 * FEATURE under test (nexus-dashboard.tsx, module docstring's
 * GRAB-EXISTING-WIRE section): pressing a CONNECTED target (input) handle
 * grabs its existing wire — the canvas edge fades (`viewEdges`) while the
 * connection line follows the pointer; the drop then re-aims (onto a valid
 * source handle → `onConnect` replace) or UNLINKS (released outside every
 * `.react-flow__handle` → `nexusFlowDisconnect` + edge pruning).
 *
 * jsdom CANNOT drive React Flow's connection drag as-is
 * (@reactflow/core/dist/esm/index.js handlePointerDown): the press is
 * resolved through `document.elementFromPoint` (which handle was hit) and
 * every move scans `document.elementsFromPoint` (which handle is hovered) —
 * both are layout hit-tests jsdom has no answer for. They are PINNED here to
 * one mutable probe (`pointerElement`) that each gesture phase sets
 * explicitly — the deterministic stand-in for "what is under the pointer
 * right now". `ResizeObserver` is stubbed the same way (jsdom lacks it;
 * React Flow's wrapper subscribes at mount).
 *
 * Gesture event flow through the REAL React Flow plumbing: fireEvent's
 * mouseDown lands on the actual Handle div (React synthetic onMouseDown →
 * handlePointerDown → store listeners on `document`); mouseMove/mouseUp are
 * dispatched onto `document`/the drop target and bubble into those document
 * listeners. No React Flow internals are mocked — only the two hit-test
 * probes are pinned.
 *
 * Event-ordering fact the tests rely on (and guard): `onConnect` fires
 * BEFORE `onConnectEnd` on the same pointerup (handlePointerDown's
 * onPointerUp, @reactflow/core/dist/esm/index.js) — the re-aim test asserts
 * the replace won over the pending unlink.
 *
 * PACKAGE SPLIT (this suite came from the deprecated `@presource/nexus`): the
 * assertions are UNCHANGED — `nexusTree` now comes from `@presource/workspace`,
 * the engine this UI renders on top of, and `NexusDashboard` is the local
 * sibling component.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { nexusTree } from '@presource/workspace';
import { NexusDashboard } from './nexus-dashboard';

// ── jsdom hit-test / observer stubs (see the module docstring) ──────────────
// The ONE mutable probe every stub reads — set per gesture phase:
// pointerdown → the PRESSED handle; drag moves → the hovered element (a
// handle to re-aim, null to hover "nothing/pane").
let pointerElement: Element | null = null;

beforeAll(() => {
    // jsdom lacks ResizeObserver. React Flow relies on it for TWO things:
    // the wrapper size (useResizeHandler, dist/esm/index.js:1883) and —
    // critically — NODE internals (updateNodeDimensions via NodeRenderer's
    // observer, dist/esm/index.js:3166), because EdgeRenderer skips any edge
    // whose endpoints never got measured (`handleBounds` null → no render).
    // A REAL observer fires once immediately after observe(); this stub does
    // exactly that (entry carries just `.target`, all RF reads), so jsdom's
    // zero-rect handles still land in `handleBounds` and edges render.
    (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
        private readonly callback: (...args: Array<unknown>) => void;
        constructor(callback: (...args: Array<unknown>) => void) {
            this.callback = callback;
        }
        observe(target: Element) {
            this.callback([{ target }]);
        }
        unobserve() {}
        disconnect() {}
    };
    document.elementFromPoint = () => pointerElement;
    document.elementsFromPoint = () => (pointerElement ? [pointerElement] : []);
    // jsdom lacks DOMMatrixReadOnly — updateNodeDimensions (dist/esm/index.js:3856)
    // reads ONLY `.m22` from it (the viewport scale). Parsed from the transform
    // string like React Flow's own testing guide; 'none' → scale 1.
    (globalThis as { DOMMatrixReadOnly?: unknown }).DOMMatrixReadOnly = class {
        readonly m22: number;
        constructor(transform: string) {
            const scale = /scale\(([\d.]+)\)/.exec(transform)?.[1];
            this.m22 = scale !== undefined ? Number(scale) : 1;
        }
    };
    // jsdom reports offsetWidth/offsetHeight as 0 — but updateNodeDimensions
    // ignores zero-sized nodes entirely (dist/esm/index.js:3872-3874), so
    // `handleBounds` would never populate and NO edge would ever render.
    // Answer nonzero sizes (inline style first, else 1px).
    Object.defineProperties(globalThis.HTMLElement.prototype, {
        offsetHeight: {
            configurable: true,
            get(this: HTMLElement) {
                return Number.parseFloat(this.style.height) || 1;
            },
        },
        offsetWidth: {
            configurable: true,
            get(this: HTMLElement) {
                return Number.parseFloat(this.style.width) || 1;
            },
        },
    });
});

afterEach(() => {
    pointerElement = null;
});

// ── Fixtures + gesture helpers ──────────────────────────────────────────────

// Node 1 feeds node 2's `model` input (one live wire to grab); node 2 also
// carries an UNCONNECTED number row (`seed`) for the "no wire to grab"
// scenario.
const buildTree = () =>
    nexusTree([
        { id: 1, name: 'CheckpointLoader', values: { ckpt_name: { value: 'sdxl.safetensors', type: 'string' } } },
        { id: 2, name: 'Sampler', values: { model: ['1', 'ckpt_name'], seed: { value: 42, type: 'number' } } },
    ]);

// Two sources BOTH wired into node 3's `[]` collector input (multi-input).
const buildCollectorTree = () =>
    nexusTree([
        { id: 1, name: 'LoaderA', values: { ckpt_name: { value: 'a.safetensors', type: 'string' } } },
        { id: 2, name: 'LoaderB', values: { ckpt_name: { value: 'b.safetensors', type: 'string' } } },
        { id: 3, name: 'Stack', values: { many: { value: [], links: [['1', 'ckpt_name'], ['2', 'ckpt_name']] } } },
    ]);

// Handle lookups by React Flow's DOM attributes (Handle renders
// data-nodeid/data-handleid/data-id — @reactflow/core/dist/esm/index.js).
const handleOf = (nodeId: string, handleId: string): HTMLElement => {
    const el = document.querySelector(`.react-flow__handle[data-nodeid="${nodeId}"][data-handleid="${handleId}"]`);
    if (!el) throw new Error(`handle ${nodeId}:${handleId} not rendered`);
    return el as HTMLElement;
};
const targetHandleOf = (nodeId: string, key: string): HTMLElement => handleOf(nodeId, key);
const sourceHandleOf = (nodeId: string, key: string): HTMLElement => handleOf(nodeId, `out-${key}`);

const paneElement = (): HTMLElement => {
    const el = document.querySelector('.react-flow__pane');
    if (!el) throw new Error('pane not rendered');
    return el as HTMLElement;
};

// The only rendered edge's path element (fixtures hold exactly one wire —
// except the collector fixture, which never fades anything).
const edgePath = (): SVGPathElement => {
    const el = document.querySelector('.react-flow__edge-path');
    if (!el) throw new Error('edge path not rendered');
    return el as SVGPathElement;
};

// One full drag: press `handle` (probe = the handle, so the pointerdown hit
// test resolves its type), move the pointer with `hover` pinned as the
// hovered element (null = over nothing), release over `releaseTarget`.
const dragHandleTo = (handle: HTMLElement, hover: Element | null, releaseTarget: Element) => {
    pointerElement = handle;
    fireEvent.mouseDown(handle, { button: 0 });
    pointerElement = hover;
    fireEvent.mouseMove(document, { clientX: 40, clientY: 40 });
    fireEvent.mouseUp(releaseTarget, { clientX: 40, clientY: 40 });
    pointerElement = null;
};

describe('NexusDashboard grab-existing-wire', () => {
    test('dragging a connected input wire onto the pane UNLINKS it (tree + canvas)', () => {
        const tree = buildTree();
        const sink = tree.get(2);
        if (!sink) throw new Error('sink missing');
        render(<NexusDashboard tree={tree} />);

        // Pre-gesture sanity: one adapted edge, live scalar link on the input.
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
        expect(sink.values.model.link).toEqual(['1', 'ckpt_name']);

        // GRAB the wire at the input: pressing renders the held edge faded.
        const input = targetHandleOf('2', 'model');
        pointerElement = input;
        fireEvent.mouseDown(input, { button: 0 });
        expect(edgePath().style.opacity).toBe('0.25');

        // DROP outside every handle: hovering nothing, released over the pane.
        pointerElement = null;
        fireEvent.mouseMove(document, { clientX: 400, clientY: 400 });
        fireEvent.mouseUp(paneElement(), { clientX: 400, clientY: 400 });
        pointerElement = null;

        // Tree side: the scalar link is cleared (entry itself preserved).
        expect(sink.values.model.link).toBeNull();
        // Canvas side: the edge is pruned.
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(0);
    });

    test('a bare CLICK on a connected input does NOT unlink the wire', () => {
        const tree = buildTree();
        const sink = tree.get(2);
        if (!sink) throw new Error('sink missing');
        render(<NexusDashboard tree={tree} />);

        // Press AND release over the same input handle (no pointer travel):
        // the release target is itself a `.react-flow__handle`, so the
        // outside-drop unlink must not fire.
        const input = targetHandleOf('2', 'model');
        dragHandleTo(input, input, input);

        expect(sink.values.model.link).toEqual(['1', 'ckpt_name']);
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
        // The grab cleared on pointerup — the held-wire fade is gone.
        expect(edgePath().style.opacity).toBe('');
    });

    test('dropping the grabbed wire onto a SOURCE handle re-aims it — never unlinks', () => {
        const tree = buildTree();
        const sink = tree.get(2);
        if (!sink) throw new Error('sink missing');
        render(<NexusDashboard tree={tree} />);

        // Grab node 2's `model` input wire and land it on node 1's
        // `out-ckpt_name` source handle: a VALID re-aim, so onConnect fires
        // first (ordering guarantee) and disarms the pending unlink.
        const input = targetHandleOf('2', 'model');
        const source = sourceHandleOf('1', 'ckpt_name');
        dragHandleTo(input, source, source);

        // Same wire re-applied by the single-link replace — intact, and the
        // canvas still shows exactly one, un-faded edge.
        expect(sink.values.model.link).toEqual(['1', 'ckpt_name']);
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
        expect(edgePath().style.opacity).toBe('');
    });

    test('dropping the grabbed wire onto a handle that CANNOT accept keeps the wire', () => {
        const tree = buildTree();
        const sink = tree.get(2);
        if (!sink) throw new Error('sink missing');
        render(<NexusDashboard tree={tree} />);

        // A TARGET handle of the same node is an invalid drop end in React
        // Flow's strict connection mode (target→target) — but it is still a
        // connection HANDLE, so the release reads as "on an input handler",
        // not as a drop outside: the wire survives.
        const input = targetHandleOf('2', 'model');
        const otherTarget = targetHandleOf('2', 'seed');
        dragHandleTo(input, otherTarget, otherTarget);

        expect(sink.values.model.link).toEqual(['1', 'ckpt_name']);
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
    });

    test('dragging an UNCONNECTED input to the pane changes nothing', () => {
        const tree = buildTree();
        const sink = tree.get(2);
        if (!sink) throw new Error('sink missing');
        render(<NexusDashboard tree={tree} />);

        // `seed` carries no wire — the gesture is a plain (failed) new-wire
        // drag: nothing is grabbed, so nothing can be unlinked.
        const input = targetHandleOf('2', 'seed');
        dragHandleTo(input, null, paneElement());

        expect(sink.values.model.link).toEqual(['1', 'ckpt_name']);
        expect(sink.values.seed).toEqual({ value: 42, link: null, type: 'number' });
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
    });

    test('a MULTI-INPUT ([]) collector handle never unlinks on drop-outside', () => {
        const tree = buildCollectorTree();
        const stack = tree.get(3);
        if (!stack) throw new Error('stack missing');
        render(<NexusDashboard tree={tree} />);

        // Both collector wires adapted.
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(2);

        // Grabbing the collector's shared input handle arms NOTHING — "the
        // existing one" is ambiguous between the two wires; the gesture keeps
        // its wire-ADD semantics and the outside drop is a no-op.
        const input = targetHandleOf('3', 'many');
        dragHandleTo(input, null, paneElement());

        expect(stack.values.many.links).toEqual([
            ['1', 'ckpt_name'],
            ['2', 'ckpt_name'],
        ]);
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(2);
    });
});

// VALUE TYPE CHANGING end-to-end (badge dropdown on a HOSTED card): the
// card retargets its OWN entry locally — never propagating into the linked
// source — and breaks its own link when the wire becomes incompatible;
// the dashboard's `retypeValue` bridge half sweeps OTHER nodes' consumer
// wires (`nexusFlowBreakIncompatibleLinks`) and prunes the dead canvas edges.
describe('NexusDashboard value type changing', () => {
    // Badge dropdown helpers mirror the card-level suite
    // (nexus-flow-node.test.tsx): the row key's next sibling IS the
    // BadgeAnchor; its first child is the clickable EM badge, its second
    // (when open) the type menu.
    const badgeAnchorOf = (key: string): HTMLElement => {
        const anchor = screen.getByText(key).nextElementSibling as HTMLElement | null;
        if (!anchor) throw new Error(`badge anchor for key '${key}' missing`);
        return anchor;
    };
    const pickType = (key: string, next: string) => {
        fireEvent.click(badgeAnchorOf(key).firstElementChild as HTMLElement);
        fireEvent.click(within(badgeAnchorOf(key).children[1] as HTMLElement).getByText(next));
    };

    test('changing a LINKED row to an incompatible type breaks its OWN wire — the source node is never touched', () => {
        const tree = nexusTree([
            { id: 1, name: 'TextSource', values: { text: { value: 'hello', type: 'string' } } },
            { id: 2, name: 'TextSink', values: { prompt: { value: 'local', type: 'string', link: ['1', 'text'] } } },
        ]);
        const source = tree.get(1);
        const sink = tree.get(2);
        if (!source || !sink) throw new Error('nodes missing');
        render(<NexusDashboard tree={tree} />);

        // One live wire before the retarget.
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);

        // The sink's `prompt` row wires to the string source; picking
        // 'number' makes the wire string→number = incompatible.
        pickType('prompt', 'number');

        // No cross-node propagation: the source entry is exactly as declared.
        expect(source.values.text).toEqual({ value: 'hello', link: null, type: 'string' });
        // The sink's row broke its own link and carries the coerced DISPLAY
        // value as its local fallback ('hello' is not numeric → 0).
        expect(sink.values.prompt).toEqual({ value: 0, link: null, type: 'number' });
        // The dashboard pruned the dead canvas edge.
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(0);
    });

    test('changing a SOURCE value type breaks typed incompatible CONSUMER wires tree-wide (untyped consumers survive)', () => {
        const tree = nexusTree([
            { id: 1, name: 'TextSource', values: { text: { value: 'hello', type: 'string' } } },
            { id: 2, name: 'TypedSink', values: { prompt: { value: 'local', type: 'string', link: ['1', 'text'] } } },
            { id: 3, name: 'UntypedSink', values: { ghost: ['1', 'text'] } },
        ]);
        const source = tree.get(1);
        const typed = tree.get(2);
        const untyped = tree.get(3);
        if (!source || !typed || !untyped) throw new Error('nodes missing');
        render(<NexusDashboard tree={tree} />);
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(2);

        // Retype the SOURCE to number: the string-typed consumer's declared
        // type no longer accepts the payload → its wire breaks; the untyped
        // consumer accepts anything → its wire stays.
        pickType('text', 'number');

        expect(source.values.text).toEqual({ value: 0, link: null, type: 'number' });
        // The typed consumer is unplugged ONLY — its value/type stand.
        expect(typed.values.prompt).toEqual({ value: 'local', type: 'string', link: null });
        expect(untyped.values.ghost).toEqual({ value: undefined, link: ['1', 'text'] });
        // Exactly the typed consumer's canvas edge was pruned.
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
    });

    test('retargeting a linked row INTO eval keeps the wire flowing (eval is the universal wildcard)', () => {
        const tree = nexusTree([
            { id: 1, name: 'TextSource', values: { text: { value: 'hello', type: 'string' } } },
            { id: 2, name: 'ScriptSink', values: { prompt: { value: 'local', type: 'string', link: ['1', 'text'] } } },
        ]);
        const source = tree.get(1);
        const sink = tree.get(2);
        if (!source || !sink) throw new Error('nodes missing');
        render(<NexusDashboard tree={tree} />);
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);

        // string→eval: the eval wildcard stays compatible with the source's
        // string payload — the wire survives.
        pickType('prompt', 'eval');

        expect(source.values.text).toEqual({ value: 'hello', link: null, type: 'string' });
        // Link KEPT; the local eval type rides as the fallback declaration
        // under the still-flowing wire (fallback = the coerced display text).
        expect(sink.values.prompt).toEqual({ value: 'hello', link: ['1', 'text'], type: 'eval' });
        expect(document.querySelectorAll('.react-flow__edge')).toHaveLength(1);
    });
});

// WIRE TYPE GATE end to end (NEW-wire drags, not the grab-a-wire gesture):
// the dashboard's `isValidConnection` drop gate — backstopped by
// `nexusFlowConnect`'s own type check and the `onConnect` skip-on-refusal —
// applies `nexusFlowTypesCompatible` to BOTH ends of a dropped wire:
// typed↔typed must match exactly; 'any'/'eval' (and untyped) ends are the
// universal wildcards that take and feed anything. Each case below drags the
// REAL React Flow gesture through to the tree write and asserts the exact
// entry state + exact canvas edge count (the fixture starts wire-free, so an
// allowed drop yields exactly one edge and a refused drop yields none).
describe('NexusDashboard wire type gate (new-wire drags)', () => {
    // Node 1 holds every SOURCE kind of interest; node 2 every TARGET kind —
    // each drag exercises one rule pair end to end (the same matrix the pure
    // `nexusFlowTypesCompatible` suite pins, now through the canvas).
    const buildTypedTree = () =>
        nexusTree([
            {
                id: 1,
                name: 'Source',
                values: {
                    str: { value: 'hello', type: 'string' },
                    num: { value: 42, type: 'number' },
                    anything: { value: 'wild', type: 'any' },
                    script: { value: 'input / 2', type: 'eval' },
                },
            },
            {
                id: 2,
                name: 'Sink',
                values: {
                    str: { value: '', type: 'string' },
                    num: { value: 0, type: 'number' },
                    anything: { value: undefined, type: 'any' },
                    script: { value: '', type: 'eval' },
                },
            },
        ]);

    // One full new-wire drag: press the source row's OUT handle, hover and
    // release on the target row's IN handle. Scoped to `container` so the edge
    // count cannot leak in from any other mounted canvas.
    const dragSourceKeyToTargetKey = (sourceKey: string, targetKey: string) => {
        const tree = buildTypedTree();
        const sink = tree.get(2);
        if (!sink) throw new Error('sink missing');
        const { container } = render(<NexusDashboard tree={tree} />);
        dragHandleTo(sourceHandleOf('1', sourceKey), targetHandleOf('2', targetKey), targetHandleOf('2', targetKey));
        return { sink, edges: container.querySelectorAll('.react-flow__edge').length };
    };

    test('string → number is REFUSED end to end (no tree link, no canvas edge)', () => {
        const { sink, edges } = dragSourceKeyToTargetKey('str', 'num');
        // The target entry is exactly as declared — the refused drop wrote nothing.
        expect(sink.values.num).toEqual({ value: 0, type: 'number', link: null });
        expect(edges).toBe(0);
    });

    test('number → string is REFUSED end to end (no tree link, no canvas edge)', () => {
        const { sink, edges } = dragSourceKeyToTargetKey('num', 'str');
        expect(sink.values.str).toEqual({ value: '', type: 'string', link: null });
        expect(edges).toBe(0);
    });

    test('string → string lands (link written into the tree + exactly one canvas edge)', () => {
        const { sink, edges } = dragSourceKeyToTargetKey('str', 'str');
        expect(sink.values.str).toEqual({ value: '', type: 'string', link: ['1', 'str'] });
        expect(edges).toBe(1);
    });

    test("'any' accepts anything: any → number lands (wildcard SOURCE end)", () => {
        const { sink, edges } = dragSourceKeyToTargetKey('anything', 'num');
        expect(sink.values.num).toEqual({ value: 0, type: 'number', link: ['1', 'anything'] });
        expect(edges).toBe(1);
    });

    test("anything can feed 'any': number → any lands (wildcard TARGET end)", () => {
        const { sink, edges } = dragSourceKeyToTargetKey('num', 'anything');
        expect(sink.values.anything).toEqual({ value: undefined, type: 'any', link: ['1', 'num'] });
        expect(edges).toBe(1);
    });

    test("'eval' accepts anything: eval → number lands (wildcard SOURCE end)", () => {
        const { sink, edges } = dragSourceKeyToTargetKey('script', 'num');
        expect(sink.values.num).toEqual({ value: 0, type: 'number', link: ['1', 'script'] });
        expect(edges).toBe(1);
    });

    test("anything can feed 'eval': number → eval lands (wildcard TARGET end)", () => {
        const { sink, edges } = dragSourceKeyToTargetKey('num', 'script');
        expect(sink.values.script).toEqual({ value: '', type: 'eval', link: ['1', 'num'] });
        expect(edges).toBe(1);
    });

    // CHAINED source (the relay-row hole): node 2's `chain` row is a PURE link
    // into node 1's string value — its badge shows the terminal's 'string',
    // but the row itself declares NO type. The old declared-type gate read
    // that undeclared end as the 'any' wildcard, so the wire dropped onto the
    // number slot and the receiving badge flipped 'number' → 'string' (the
    // mirror display). All three surfaces now judge the SOURCE end by the
    // wire's PAYLOAD type (the terminal's declared kind), so the drop is
    // refused — while the same wire still feeds a string slot.
    test('a CHAINED string source (link-only relay row) is REFUSED against a number target end to end', () => {
        const tree = nexusTree([
            { id: 1, name: 'TextSource', values: { text: { value: 'hello', type: 'string' } } },
            { id: 2, name: 'Relay', values: { chain: ['1', 'text'] } },
            { id: 3, name: 'Sink', values: { num: { value: 0, type: 'number' }, str: { value: '', type: 'string' } } },
        ]);
        const sink = tree.get(3);
        if (!sink) throw new Error('sink missing');
        const { container } = render(<NexusDashboard tree={tree} />);

        dragHandleTo(sourceHandleOf('2', 'chain'), targetHandleOf('3', 'num'), targetHandleOf('3', 'num'));

        // The number slot is byte-for-byte untouched — no tree link written…
        expect(sink.values.num).toEqual({ value: 0, type: 'number', link: null });
        // …and no NEW edge drawn (refused at every gate) — only the fixture's
        // own 1→2 chain edge remains on the canvas.
        expect(container.querySelectorAll('.react-flow__edge').length).toBe(1);
    });

    test('the SAME chained source feeds a string target (relay payload type = terminal string)', () => {
        const tree = nexusTree([
            { id: 1, name: 'TextSource', values: { text: { value: 'hello', type: 'string' } } },
            { id: 2, name: 'Relay', values: { chain: ['1', 'text'] } },
            { id: 3, name: 'Sink', values: { num: { value: 0, type: 'number' }, str: { value: '', type: 'string' } } },
        ]);
        const sink = tree.get(3);
        if (!sink) throw new Error('sink missing');
        const { container } = render(<NexusDashboard tree={tree} />);

        dragHandleTo(sourceHandleOf('2', 'chain'), targetHandleOf('3', 'str'), targetHandleOf('3', 'str'));

        expect(sink.values.str).toEqual({ value: '', type: 'string', link: ['2', 'chain'] });
        // The fixture's 1→2 chain edge + the new 2→3 wire = exactly two.
        expect(container.querySelectorAll('.react-flow__edge').length).toBe(2);
    });
});
