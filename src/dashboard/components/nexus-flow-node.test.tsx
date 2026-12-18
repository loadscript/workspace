/**
 * NexusFlowNode row-layout + inline value-editing tests.
 *
 * LAYOUT asserts the per-row DOM structure: the value type badge
 * ('string' | 'number' | 'boolean' | 'select' | 'eval' | 'any' | '[]') renders
 * IMMEDIATELY beside its key label inside ONE shared `KeyCluster` span —
 * the row's left unit — instead of floating mid-row as a direct
 * `space-between` child. Every value has a type: an UNDECLARED one reads
 * 'any' (the wildcard — takes anything, outputs anything; `nexusValueTypeOf`)
 * and its badge is clickable like every other non-collector badge. The badge
 * sits inside a `BadgeAnchor` span
 * (position: relative — it holds the type-change dropdown when open), so the
 * badge EM is `keyEl.nextElementSibling.firstElementChild`. The value cell
 * follows the cluster, pinned to the row's right edge (`flex: 1` +
 * `justifyContent: flex-end` on ValueCell — never a `marginLeft: auto`),
 * before the optional inherited-row SourceBadge.
 *
 * EDITING asserts the contentEditable behavior: number/string values commit
 * parsed text into the LIVE tree node (own entries mutate in place; inherited
 * rows materialize a Java-style override on the child), and select values
 * autosuggest-filter their options, committing only a listed option.
 *
 * Row DOM child sequence (own row):       [handle-left, span(cluster), span(value), handle-right]
 * Row DOM child sequence (inherited row): [handle-left, span(cluster), span(value), span(from #id), handle-right]
 * (handles are absolutely positioned by reactflow's CSS but remain DOM
 * children of the Row in JSX order; the editable value cell nests its
 * contentEditable span INSIDE the top-level span — see nexus-flow-node.tsx).
 *
 * Rendering requires `ReactFlowProvider`: `useEdges()`, `<Handle>` and
 * `<NodeResizer>` all read the reactflow zustand store; without a provider
 * reactflow throws (reactflow@11.11.4 store context). The provider's empty
 * store means NO edge-connected handles — irrelevant here: only DOM
 * structure and tree write-backs are asserted, not handle visibility.
 *
 * `useUpdateNodeInternals` is MOCKED (returns the hoisted spy): the reorder
 * tests assert the component asks React Flow to re-measure its handles after
 * a row-layout change (the browser-visible fix — wires re-anchor to moved
 * rows). The real hook targets `store.domNode` (absent in the bare provider)
 * and defers into requestAnimationFrame, so a spy on the request itself is
 * the deterministic observable.
 *
 * PACKAGE SPLIT (this suite came from the deprecated `@presource/nexus`, where
 * every symbol arrived through one barrel): the assertions are UNCHANGED — only
 * the import sources moved. Engine symbols (tree/adapter/connect, the pure
 * record-editing helpers, the canvas-bridge and flow-data types) come from
 * `@presource/workspace`; the card's presentation metrics come from
 * `./flow-node-geometry` (UI-owned); the component and the bridge context are
 * local siblings.
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from 'reactflow';
import {
    nexusCoerceValueForType,
    nexusFlowAdapter,
    nexusFlowConnect,
    nexusNewValueKey,
    nexusNodeValueEval,
    nexusRenameKey,
    nexusReorderKeys,
    nexusReorderValues,
    nexusTree,
    nexusValueTypeChoices,
    type NexusCanvasBridge,
    type NexusFlowNodeData,
    type NexusNodeSpec,
    type NexusTreeInstance,
} from '@presource/workspace';
// The PRESENTATION METRICS are UI-owned (they are the card's own CSS
// arithmetic), so the suite asserts them through this package's geometry
// module — the same symbols the component renders with.
import {
    NEXUS_NODE_BADGE_CHAR_WIDTH,
    NEXUS_NODE_BODY_PADDING_BOTTOM,
    NEXUS_NODE_BORDER_HEIGHT,
    NEXUS_NODE_CHAR_WIDTH,
    NEXUS_NODE_FOOTER_HEIGHT,
    NEXUS_NODE_HEADER_HEIGHT,
    NEXUS_NODE_MIN_HEIGHT,
    NEXUS_NODE_ROW_HEIGHT,
    nexusNodeContentHeight,
    nexusNodeRequiredWidth,
} from './flow-node-geometry';
import { NexusFlowNode } from './nexus-flow-node';
// The context PROVIDER is UI-owned; the bridge type it carries is the engine's.
import { NexusCanvasBridgeContext } from './nexus-canvas-bridge';

// Hoisted spy replacing reactflow's `useUpdateNodeInternals` (see the module
// docstring). `vi.mock` is constructor-hoisted, so the spy must be created in
// `vi.hoisted` to exist before the mock factory runs.
const { updateNodeInternalsSpy } = vi.hoisted(() => ({ updateNodeInternalsSpy: vi.fn() }));
vi.mock('reactflow', async (importOriginal) => {
    const actual = await importOriginal<typeof import('reactflow')>();
    return { ...actual, useUpdateNodeInternals: () => updateNodeInternalsSpy };
});

// Renders the custom node card inside a bare store provider (no canvas).
// `NexusFlowNode` destructures only { id, selected, data } from NodeProps, so
// a partial props object suffices — the cast documents that exactly. Without
// a bridge provider the card falls back to the DEFAULT no-op bridge
// (NEXUS_CANVAS_BRIDGE_DEFAULT) — local commits still write the live tree.
//
// The Shell's `getBoundingClientRect` is PINNED to a plausible card-sized
// rect: jsdom reports all-zero DOM rects, which the drag-out removal
// listener would read as "every pointer position is off-card" — breaking the
// in-card reorders in drag gestures. Removal tests RE-pin this explicitly.
const renderNode = (nodeId: string, data: NexusFlowNodeData, bridge?: NexusCanvasBridge) => {
    const result = render(
        <ReactFlowProvider>
            {bridge ? (
                <NexusCanvasBridgeContext.Provider value={bridge}>
                    <NexusFlowNode
                        {...({ id: nodeId, selected: false, data } as unknown as NodeProps<NexusFlowNodeData>)}
                    />
                </NexusCanvasBridgeContext.Provider>
            ) : (
                <NexusFlowNode
                    {...({ id: nodeId, selected: false, data } as unknown as NodeProps<NexusFlowNodeData>)}
                />
            )}
        </ReactFlowProvider>,
    );
    const shell = result.container.firstElementChild as HTMLElement | null;
    if (shell) {
        shell.getBoundingClientRect = () => ({
            left: 0,
            top: 0,
            right: 208,
            bottom: 266,
            width: 208,
            height: 266,
            x: 0,
            y: 0,
            toJSON: () => ({}),
        });
    }
    return result;
};

// ── Shared fixture ──────────────────────────────────────────────────────────
// Node 2's values exercise EVERY badge variant AND every editing kind:
// - link-only entry   → resolves to node 1's ckpt_name: shows the ORIGINAL
//   value ('sdxl.safetensors') with the TERMINAL entry's type badge
//   ('string'), edits inline with commits landing on node 1
// - explicit 'number' / 'string' → contentEditable
// - `options` present → normalization implies 'select' (nexusNodeValue's
//   structured-entry branch, @presource/workspace) → contentEditable +
//   autosuggest (3 options, two sharing
//   the 'eul' prefix, so filter assertions are meaningful)
// - scalar boolean    → type inferred as 'boolean' → read-only
// The spec array is module-shared; nexusTree normalization shallow-copies
// every structured entry (nexusNodeValue, @presource/workspace), so a built tree
// never mutates the spec — only the `options` array REFERENCE is shared
// (never mutated by editing).
const BASE_SPEC: NexusNodeSpec[] = [
    { id: 1, name: 'PromptSource', values: { ckpt_name: { value: 'sdxl.safetensors', type: 'string' } } },
    {
        id: 2,
        name: 'Sampler',
        values: {
            model: ['1', 'ckpt_name'],
            seed: { value: 42, type: 'number' },
            prompt: { value: 'a fox', type: 'string' },
            sampler_name: { value: 'euler', options: ['euler', 'euler_ancestral', 'lms'] },
            denoise: true,
        },
    },
];

// A FRESH tree per test — editing tests mutate the tree (that is the point of
// the feature), so module-shared trees would leak committed values between
// tests.
const buildTree = (): NexusTreeInstance => nexusTree(BASE_SPEC);

// Adds node 3 EXTENDING node 2 (`type: '2'`, Java-style) with only `steps` of
// its own — every node-2 row renders inherited+dim ("from #2") on node 3.
const buildTreeWithChild = (): NexusTreeInstance =>
    nexusTree([...BASE_SPEC, { id: 3, type: '2', name: 'TurboSampler', values: { steps: 20 } }]);

// Chained-link fixture: node 5's `samples` links to node 2's `seed` — and
// seed is a plain number, so the chain is one hop to the TERMINAL entry.
// (For a multi-hop shape see the adapter-level nexusFlowResolveLink tests.)
const buildTreeWithChain = (): NexusTreeInstance =>
    nexusTree([...BASE_SPEC, { id: 5, name: 'ChainConsumer', values: { samples: ['2', 'seed'] } }]);

// Unresolvable links: node 9's `ghost` dangles at a missing node; nodes
// 10/11's x/y form a LINK CYCLE (each links to the other's linked value).
const buildTreeWithBrokenLinks = (): NexusTreeInstance =>
    nexusTree([
        ...BASE_SPEC,
        { id: 9, name: 'Dangler', values: { ghost: ['99', 'nope'] } },
        { id: 10, name: 'LoopA', values: { x: ['11', 'y'] } },
        { id: 11, name: 'LoopB', values: { y: ['10', 'x'] } },
    ]);

// Adapter lookup with an exact-miss guard (no non-null assertions).
const adaptNode = (tree: NexusTreeInstance, id: string): NexusFlowNodeData => {
    const node = nexusFlowAdapter(tree).nodes.find((n) => n.id === id);
    if (!node) throw new Error(`node ${id} missing from adapted flow`);
    return node.data;
};

// Exact per-row expectations — key, badge text, and preview text, in the
// EFFECTIVE values' insertion order (string keys keep spec order). The
// LINKED row (`model`) shows the resolved ORIGINAL value and the terminal
// entry's type — never the raw '← id:key' ref. The BOOLEAN row (`denoise`)
// carries the click-toggle's exact switch text (`[✓] true`) — the width
// budget and the render share `toggleTextOf`.
const EXPECTED_ROWS: Array<{ key: string; type: string; preview: string }> = [
    { key: 'model', type: 'string', preview: 'sdxl.safetensors' },
    { key: 'seed', type: 'number', preview: '42' },
    { key: 'prompt', type: 'string', preview: 'a fox' },
    { key: 'sampler_name', type: 'select', preview: 'euler' },
    { key: 'denoise', type: 'boolean', preview: '[✓] true' },
];

/** Maps a Row DOM child to its structural kind for exact sequence matching. */
const childKind = (el: Element): string => {
    // Handle divs carry reactflow's position classes (emotion className is
    // merged in too, so classList — not equality — is the matcher).
    if (el.classList.contains('react-flow__handle-left')) return 'handle-left';
    if (el.classList.contains('react-flow__handle-right')) return 'handle-right';
    return el.tagName.toLowerCase();
};

/** Types `text` into a contentEditable field (DOM write + input event). */
const typeInto = (el: HTMLElement, text: string) => {
    el.textContent = text;
    fireEvent.input(el);
};

describe('NexusFlowNode row layout', () => {
    test('the type badge is glued to its key label inside one shared left cluster', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));

        // Exactly one row per value — one left handle per row.
        expect(document.querySelectorAll('.react-flow__handle-left')).toHaveLength(5);
        expect(document.querySelectorAll('.react-flow__handle-right')).toHaveLength(5);

        for (const expected of EXPECTED_ROWS) {
            const keyEl = screen.getByText(expected.key);

            // The badge's anchor is the label's IMMEDIATE next sibling —
            // glued, never spread across a space-between gap. The anchor
            // (position:relative) holds the EM badge and, when its type-change
            // dropdown is open, the menu.
            const anchor = keyEl.nextElementSibling;
            expect(anchor?.tagName).toBe('SPAN');
            const badge = anchor?.firstElementChild;
            expect(badge?.tagName).toBe('EM');
            expect(badge?.textContent).toBe(expected.type);

            // Label + badge anchor are the ONLY two children of their shared
            // cluster.
            const cluster = keyEl.parentElement;
            expect(cluster?.tagName).toBe('SPAN');
            expect(cluster?.children.length).toBe(2);
            expect(cluster?.children[0]).toBe(keyEl);
            expect(cluster?.children[1]).toBe(anchor);

            // The cluster's next sibling is the value cell (read-only Preview
            // span or the editable ValueCell — the EDITABLE cell nests its
            // contentEditable inside, so the top-level text is the value).
            const value = cluster?.nextElementSibling;
            expect(value?.tagName).toBe('SPAN');
            expect(value?.textContent).toBe(expected.preview);
        }
    });

    test('each row yields the left handle, the label cluster, the value cell, and the right handle — in that order', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));

        // Exact full-row child sequence for EVERY value row (own rows: no
        // SourceBadge between the value cell and the source handle).
        for (const expected of EXPECTED_ROWS) {
            const row = screen.getByText(expected.key).closest('div');
            expect(row ? [...row.children].map(childKind) : []).toEqual([
                'handle-left',
                'span', // KeyCluster: [Key, TypeBadge]
                'span', // value cell (Preview span, or ValueCell wrapping EditableBox)
                'handle-right',
            ]);
        }
    });

    test('inherited rows keep the badge glued to the label (SourceBadge appends after the value cell)', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));

        // Six effective rows: five inherited from #2 + own `steps`.
        expect(document.querySelectorAll('.react-flow__handle-left')).toHaveLength(6);
        // Five inherited attributions ("from #2"), none for the own row.
        expect(screen.getAllByText('from #2')).toHaveLength(5);

        // The inherited `seed` row: badge still beside the label (inside its
        // anchor); SourceBadge sits AFTER the value cell, before the right
        // handle.
        const keyEl = screen.getByText('seed');
        const anchor = keyEl.nextElementSibling;
        expect(anchor?.tagName).toBe('SPAN');
        const badge = anchor?.firstElementChild;
        expect(badge?.tagName).toBe('EM');
        expect(badge?.textContent).toBe('number');
        const cluster = keyEl.parentElement;
        expect(cluster?.children.length).toBe(2);
        const row = keyEl.closest('div');
        expect(row ? [...row.children].map(childKind) : []).toEqual([
            'handle-left',
            'span', // KeyCluster: [Key, TypeBadge]
            'span', // value cell
            'span', // SourceBadge ("from #2")
            'handle-right',
        ]);
    });
});

describe('NexusFlowNode inline value editing', () => {
    test('number, string, select AND resolved-linked previews are contentEditable; boolean rows get a switch instead', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));

        const attr = (text: string) => screen.getByText(text).getAttribute('contenteditable');
        expect(attr('42')).toBe('true'); // number row edits inline
        expect(attr('a fox')).toBe('true'); // string row edits inline
        expect(attr('euler')).toBe('true'); // select row edits inline (+ autosuggest)
        expect(attr('sdxl.safetensors')).toBe('true'); // linked row edits the ORIGINAL value inline
        // The boolean row is NOT a text field — one switch in the value cell.
        const toggle = screen.getByRole('switch', { name: '[✓] true' });
        expect(toggle.getAttribute('contenteditable')).toBeNull();
        expect(screen.getAllByRole('switch')).toHaveLength(1);
    });

    test('an eval row renders its script text in an editable field (eval badge; no execution at edit time)', () => {
        const tree = nexusTree([
            { id: 30, name: 'Calc', values: { formula: { value: 'steps * 2', type: 'eval' as const } } },
        ]);
        renderNode('30', adaptNode(tree, '30'));

        // Badge shows the declared eval kind; the preview IS the script text.
        const badge = screen.getByText('eval');
        const field = screen.getByText('steps * 2');
        expect(field.getAttribute('contenteditable')).toBe('true');

        // Committing writes the RAW script back into the live entry — the
        // else-branch of EditablePreview.commit stores the text verbatim and
        // NEVER evaluates it (evaluation is resolution-time, node.ts's
        // nexusNodeValueEval).
        const calc = tree.get(30);
        if (!calc) throw new Error('calc missing');
        typeInto(field, 'cfg + 1');
        fireEvent.blur(field);
        expect(calc.values.formula).toEqual({ value: 'cfg + 1', link: null, type: 'eval' });
        expect(badge.textContent).toBe('eval');
    });

    test('editing a number writes the parsed value into the live tree node (own entry mutated in place)', () => {
        const tree = buildTree();
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        const entry = sampler.values.seed; // capture the own entry BEFORE the edit
        renderNode('2', adaptNode(tree, '2'));

        const el = screen.getByText('42');
        typeInto(el, '128');
        fireEvent.blur(el); // THE commit path

        expect(sampler.values.seed.value).toBe(128); // parsed to a NUMBER, not the string '128'
        expect(sampler.values.seed).toBe(entry); // own entry object mutated IN PLACE
        expect(el.textContent).toBe('128'); // card surface reflects the commit
    });

    test('Enter commits a number immediately (no synthetic blur needed)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('42');
        typeInto(el, '77');
        fireEvent.keyDown(el, { key: 'Enter' }); // commits directly + swallows the newline

        expect(sampler.values.seed.value).toBe(77);
        expect(el.textContent).toBe('77');
    });

    test('invalid or empty number text reverts to the current value on commit', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('42');
        typeInto(el, 'abc');
        fireEvent.blur(el);
        expect(sampler.values.seed.value).toBe(42); // garbage is NOT coerced to 0
        expect(el.textContent).toBe('42'); // canonical text restored by hand

        typeInto(el, '   ');
        fireEvent.blur(el);
        expect(sampler.values.seed.value).toBe(42); // empty text is not an edit
        expect(el.textContent).toBe('42');
    });

    test('editing a string trims outer whitespace and strips pasted newlines', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('a fox');
        typeInto(el, '  a robot ');
        fireEvent.blur(el);
        expect(sampler.values.prompt.value).toBe('a robot');

        typeInto(el, 'multi\nline'); // pasted newline stripped — rows stay single-line
        fireEvent.blur(el);
        expect(sampler.values.prompt.value).toBe('multiline');
    });

    test('Escape reverts typed text without writing', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('a fox');
        typeInto(el, 'zzzz');
        fireEvent.keyDown(el, { key: 'Escape' });

        expect(sampler.values.prompt.value).toBe('a fox'); // untouched
        expect(el.textContent).toBe('a fox'); // field text reverted
    });

    test('select: focusing lists every option; typing filters them; mousedown picks the highlighted match', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('euler');
        fireEvent.focus(el); // fresh focus → FULL list, not pre-filtered by the value
        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
            'euler',
            'euler_ancestral',
            'lms',
        ]);

        typeInto(el, 'eul'); // case-insensitive substring filter
        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
            'euler',
            'euler_ancestral',
        ]);

        fireEvent.mouseDown(screen.getAllByRole('option')[1]); // mousedown = pick (click would blur first)
        expect(sampler.values.sampler_name.value).toBe('euler_ancestral'); // CANONICAL option committed
        expect(screen.queryAllByRole('option')).toHaveLength(0); // menu closed by the commit
        expect(el.textContent).toBe('euler_ancestral'); // field shows the committed option
    });

    test('select: Enter commits the arrow-key-highlighted match', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('euler');
        fireEvent.focus(el);
        typeInto(el, 'eul'); // matches: ['euler', 'euler_ancestral'] — highlight starts at index 0
        fireEvent.keyDown(el, { key: 'ArrowDown' }); // highlight: 0 → 1
        fireEvent.keyDown(el, { key: 'Enter' }); // stages + commits the highlight

        expect(sampler.values.sampler_name.value).toBe('euler_ancestral');
        expect(el.textContent).toBe('euler_ancestral');
    });

    test('select: non-option text reverts to the current value on commit', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('euler');
        fireEvent.focus(el);
        typeInto(el, 'zzz');
        expect(screen.queryAllByRole('option')).toHaveLength(0); // no option matches the filter
        fireEvent.blur(el);

        expect(sampler.values.sampler_name.value).toBe('euler'); // free text is not a select edit
        expect(el.textContent).toBe('euler'); // canonical text restored
    });

    test('editing an inherited row materializes an override on the child only', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const child = tree.get(3);
        const parent = tree.get(2);
        if (!child || !parent) throw new Error('child or parent missing');

        // No OWN seed entry on the child before the edit.
        expect(child.values.seed).toBeUndefined();

        // The inherited `seed` row renders node 2's value — editing it must
        // NOT touch the ancestor.
        const el = screen.getByText('42');
        typeInto(el, '512');
        fireEvent.blur(el);

        // Java-style member override, normalized through nexusNodeValue and
        // carrying the effective entry's fields (type preserved).
        expect(child.values.seed).toEqual({ value: 512, link: null, type: 'number' });
        expect(parent.values.seed.value).toBe(42); // ancestor untouched
        expect(el.textContent).toBe('512'); // card surface shows the override

        // The child's OWN row mutates in place (entry reference preserved).
        const stepsEntry = child.values.steps;
        const stepsEl = screen.getByText('20');
        typeInto(stepsEl, '25');
        fireEvent.blur(stepsEl);
        expect(child.values.steps).toBe(stepsEntry);
        expect(child.values.steps.value).toBe(25);
    });

    test('editing a LINKED row writes into the ORIGINAL source node value — the linking entry stays a pure reference', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const source = tree.get(1);
        const sampler = tree.get(2);
        if (!source || !sampler) throw new Error('source or sampler missing');
        const modelEntry = sampler.values.model; // capture the LINK REFERENCE entry before the edit

        // Node 2's `model` row (link ['1','ckpt_name']) shows node 1's value.
        const el = screen.getByText('sdxl.safetensors');
        typeInto(el, 'v2.safetensors');
        fireEvent.blur(el);

        // The ORIGINAL node's value was edited...
        expect(source.values.ckpt_name.value).toBe('v2.safetensors');
        // ...NOT the node carrying the link: the linking entry is untouched
        // (still a pure reference, no local override value materialized).
        // NOTE: the link keeps the spec's STRING id form ('1') — nexusNodeValue
        // preserves the tuple verbatim (its link-ref branch, @presource/workspace).
        expect(sampler.values.model).toBe(modelEntry);
        expect(sampler.values.model).toEqual({ value: undefined, link: ['1', 'ckpt_name'] });
        expect(el.textContent).toBe('v2.safetensors'); // card surface reflects the commit
    });

    test('linked-row editing validates against the TERMINAL type (number junk reverts, source untouched)', () => {
        const tree = buildTreeWithChain();
        renderNode('5', adaptNode(tree, '5'));
        const sampler = tree.get(2);
        const chain = tree.get(5);
        if (!sampler || !chain) throw new Error('sampler or chain missing');

        // Node 5's `samples` row links to node 2's `seed` (a NUMBER terminal)
        // — the row shows the wire payload and carries the terminal's badge.
        const el = screen.getByText('42');
        expect(el.getAttribute('contenteditable')).toBe('true');
        expect(screen.getByText('samples').nextElementSibling?.textContent).toBe('number');

        typeInto(el, '99');
        fireEvent.blur(el);
        // The commit landed on node 2 (the ORIGINAL value), not node 5.
        expect(sampler.values.seed.value).toBe(99);
        expect(chain.values.samples).toEqual({ value: undefined, link: ['2', 'seed'] });
        expect(el.textContent).toBe('99');

        // A numerically-invalid commit reverts — the SOURCE stays untouched.
        typeInto(el, 'abc');
        fireEvent.blur(el);
        expect(sampler.values.seed.value).toBe(99);
        expect(el.textContent).toBe('99');
    });

    test('DANGLING and CYCLIC links stay read-only and keep the ref text (no value to show)', () => {
        const tree = buildTreeWithBrokenLinks();
        renderNode('9', adaptNode(tree, '9'));
        // Missing source node → no value exists to display → the raw ref.
        const dangling = screen.getByText('← 99:nope');
        expect(dangling.getAttribute('contenteditable')).toBeNull();
    });

    test('a link CYCLE resolves to nothing — read-only ref text, badges read the wildcard any', () => {
        const tree = buildTreeWithBrokenLinks();
        renderNode('10', adaptNode(tree, '10'));
        const cyclic = screen.getByText('← 11:y');
        expect(cyclic.getAttribute('contenteditable')).toBeNull();
        // No type declared → the badge reads 'any' (every value has a type).
        expect(screen.getByText('x').nextElementSibling?.textContent).toBe('any');
    });
});

describe('NexusFlowNode footer + resize bounds', () => {
    test('geometry constants are pinned: the frame floor is exactly header + footer', () => {
        expect(NEXUS_NODE_HEADER_HEIGHT).toBe(26);
        expect(NEXUS_NODE_ROW_HEIGHT).toBe(22);
        expect(NEXUS_NODE_FOOTER_HEIGHT).toBe(18);
        // The absolute frame floor (zero-row cards): title strip + footer
        // strip = 44 — DERIVED, not a standalone magic number.
        expect(NEXUS_NODE_MIN_HEIGHT).toBe(44);
        expect(NEXUS_NODE_MIN_HEIGHT).toBe(NEXUS_NODE_HEADER_HEIGHT + NEXUS_NODE_FOOTER_HEIGHT);
    });

    test('nexusNodeContentHeight: the per-node resizer floor covers every value row AND its final padding', () => {
        // Spacing constants charged into the budget — the clamp must land at
        // the padding's outer edge, not flush against the last row's text.
        expect(NEXUS_NODE_BORDER_HEIGHT).toBe(2); // Shell border-box: 1px top + 1px bottom
        expect(NEXUS_NODE_BODY_PADDING_BOTTOM).toBe(4); // breathing gap under the final row
        // header + rows * rowHeight + footer + border + final-row padding, exactly.
        expect(nexusNodeContentHeight(0)).toBe(50); // 26 + 0 + 18 + 2 + 4
        expect(nexusNodeContentHeight(1)).toBe(72); // 26 + 22 + 18 + 2 + 4
        expect(nexusNodeContentHeight(5)).toBe(160); // 26 + 5*22 + 18 + 2 + 4 (fixture node 2)
        expect(nexusNodeContentHeight(6)).toBe(182); // node 3: 5 inherited + 1 own
        // THE guarantee: even a zero-row card's floor exceeds the bare frame
        // — a resize can never push a value row (or its padding) out of view.
        expect(nexusNodeContentHeight(0)).toBeGreaterThan(NEXUS_NODE_MIN_HEIGHT);
    });

    test('every node renders a footer bar — root nodes show the BARE kind (no prefix), NO value count', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2')); // 5 effective values

        const kindEl = screen.getByText('custom');
        const footer = kindEl.parentElement as HTMLElement;

        // The "N values" readout was removed as noise: NOT hovering, the kind
        // span is the footer's ONLY child (the "+" mounts hover-only).
        expect(footer.children).toHaveLength(1);
        expect(footer.children[0]).toBe(kindEl);
        expect(footer.textContent).toBe('custom');

        // Structure: Header → Body (all five rows) → Footer, footer LAST.
        const shell = footer.parentElement;
        expect(shell?.lastElementChild).toBe(footer);
        const body = footer.previousElementSibling;
        expect(body?.tagName).toBe('DIV');
        expect(body?.children).toHaveLength(5); // the Body wrapper owns every row
        const header = body?.previousElementSibling;
        expect(header?.tagName).toBe('DIV');
        expect(header?.textContent).toContain('Sampler');
        expect(header?.textContent).toContain('#2');
    });

    test('the footer reports the node kind only, even with inherited rows', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3')); // extends node 2 → 6 effective rows

        expect(screen.getByText('2')).toBeTruthy(); // `type` IS the parent id — no 'kind:' prefix
        const footer = screen.getByText('2').parentElement as HTMLElement;
        // No inherited-inclusive count readout either ("6 values" is gone).
        expect(footer.textContent).toBe('2');
    });
});

describe('NexusFlowNode row reorder (drag & drop)', () => {
    // The fixture's value order for node 2 — every reorder assertion is
    // relative to this exact baseline.
    const BASELINE = ['model', 'seed', 'prompt', 'sampler_name', 'denoise'];

    /** jsdom has no DataTransfer — the drag handlers only touch these fields. */
    const dataTransferMock = () => ({ effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: vi.fn() });

    /**
     * Builds a native drag event React's onDrag* handlers can fully read.
     * jsdom has NO DragEvent constructor — fireEvent.dragOver & friends fall
     * back to a bare Event and DROP MouseEvent init keys (clientY), breaking
     * the before/after midline math. A real MouseEvent carries clientY;
     * dataTransfer is attached as an own property (probe-verified: the
     * testing-library fallback assigns it the same way for drag events).
     */
    const dragEvent = (type: string, clientY = 0): MouseEvent => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransferMock() });
        return event;
    };

    /** The Row div wrapping a value key (Key span → KeyCluster span → Row div). */
    const rowOf = (key: string): HTMLElement => {
        const row = screen.getByText(key).closest('div');
        if (!row) throw new Error(`row for key '${key}' missing`);
        return row;
    };

    /** Pins a row's rect so dragOver midpoint math is deterministic. */
    const pinRect = (row: HTMLElement, top = 100, height = NEXUS_NODE_ROW_HEIGHT) => {
        row.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 208, width: 208, x: 0, y: top, toJSON: () => ({}) });
    };

    /** The Body wrapper's row labels, in render order (row → KeyCluster → key field). */
    const bodyOrder = (): Array<string | undefined> => {
        // Anchor: the footer's kind span ('custom' for the fixture's node 2)
        // — the value-count span it used to key off was removed from the UI.
        const footer = screen.getByText('custom').parentElement as HTMLElement;
        const body = footer.previousElementSibling as HTMLElement;
        return [...body.children].map((row) => row.children[1]?.children[0]?.textContent);
    };

    test('nexusReorderKeys: exact splices, with identity-preserving no-ops', () => {
        expect(nexusReorderKeys(BASELINE, 'model', 'sampler_name', true)).toEqual(['seed', 'prompt', 'model', 'sampler_name', 'denoise']);
        expect(nexusReorderKeys(BASELINE, 'sampler_name', 'model', false)).toEqual(['model', 'sampler_name', 'seed', 'prompt', 'denoise']);
        expect(nexusReorderKeys(BASELINE, 'denoise', 'model', true)).toEqual(['denoise', 'model', 'seed', 'prompt', 'sampler_name']);
        // No-ops return the SAME array (identity bail) — same key, unknown
        // key, unknown target.
        expect(nexusReorderKeys(BASELINE, 'seed', 'seed', true)).toBe(BASELINE);
        expect(nexusReorderKeys(BASELINE, 'ghost', 'seed', true)).toBe(BASELINE);
        expect(nexusReorderKeys(BASELINE, 'seed', 'ghost', false)).toBe(BASELINE);
    });

    test('nexusReorderValues: rebuilds the record with moved key order; no-op keeps the record', () => {
        const source = { a: { value: 1, link: null }, b: { value: 2, link: null }, c: { value: 3, link: null } };
        const next = nexusReorderValues(source, 'a', 'c', true);
        expect(Object.keys(next)).toEqual(['b', 'a', 'c']); // `a` immediately BEFORE `c`
        expect(next.a).toBe(source.a); // entries carried by REFERENCE — only order changed
        expect(nexusReorderValues(source, 'a', 'a', false)).toBe(source);
    });

    test('own rows ARM draggable on a non-handle mousedown; inherited rows never drag', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const own = rowOf('steps');
        // Disarmed at rest: `draggable` is only enabled per gesture so a
        // handle-press can never start a row ghost-drag (handle dominance).
        expect(own.getAttribute('draggable')).toBe('false');
        fireEvent.mouseDown(own); // a press on the row body arms the HTML5 drag
        expect(own.getAttribute('draggable')).toBe('true');
        expect(own.classList.contains('nodrag')).toBe(true);
        fireEvent.mouseUp(own); // gesture over — disarmed again
        expect(own.getAttribute('draggable')).toBe('false');
        expect(rowOf('seed').getAttribute('draggable')).toBeNull(); // inherited row is fixed
    });

    test('a press on a connection handle NEVER arms the row drag (wire linking is dominant)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const row = rowOf('seed');
        const sourceHandle = row.querySelector('.react-flow__handle-right') as HTMLElement;
        const targetHandle = row.querySelector('.react-flow__handle-left') as HTMLElement;
        expect(sourceHandle).toBeTruthy();
        expect(targetHandle).toBeTruthy();

        // Presses on EITHER handle leave the row undraggable → the browser
        // starts no HTML5 drag alongside React Flow's wire drag.
        fireEvent.mouseDown(sourceHandle);
        expect(row.getAttribute('draggable')).toBe('false');
        fireEvent.mouseDown(targetHandle);
        expect(row.getAttribute('draggable')).toBe('false');

        // A previously armed row DISARMS when the next press lands on its
        // handle (press row, then press the handle before any movement).
        fireEvent.mouseDown(row);
        expect(row.getAttribute('draggable')).toBe('true');
        fireEvent.mouseDown(sourceHandle);
        expect(row.getAttribute('draggable')).toBe('false');

        // ...and the ordinary row-drag gesture still arms and works.
        fireEvent.mouseDown(row);
        fireEvent(row, dragEvent('dragstart'));
        fireEvent(row, dragEvent('dragend'));
        expect(row.getAttribute('draggable')).toBe('false'); // dragend disarms
    });

    test('dropping a row before another row rewrites node.values AND the rendered order', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // Drag `model` onto `sampler_name`'s UPPER half (clientY 105 < 100+11).
        const target = rowOf('sampler_name');
        pinRect(target);
        fireEvent(rowOf('model'), dragEvent('dragstart'));
        fireEvent(target, dragEvent('dragover', 105));
        fireEvent(target, dragEvent('drop'));
        fireEvent(rowOf('model'), dragEvent('dragend'));

        const expected = ['seed', 'prompt', 'model', 'sampler_name', 'denoise'];
        expect(Object.keys(sampler.values)).toEqual(expected); // first-class tree data (json()-ready)
        expect(bodyOrder()).toEqual(expected); // the card renders the new order
    });

    test('dropping a row after another row splices past it (lower half)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // Drag `denoise` onto `model`'s LOWER half (clientY 120 ≥ 100+11).
        const target = rowOf('model');
        pinRect(target);
        fireEvent(rowOf('denoise'), dragEvent('dragstart'));
        fireEvent(target, dragEvent('dragover', 120));
        fireEvent(target, dragEvent('drop'));
        fireEvent(rowOf('denoise'), dragEvent('dragend'));

        expect(Object.keys(sampler.values)).toEqual(['model', 'denoise', 'seed', 'prompt', 'sampler_name']);
    });

    test('a self-drop is a no-op — the values record is not even rebuilt', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        const beforeRef = sampler.values;

        const target = rowOf('model');
        pinRect(target);
        fireEvent(target, dragEvent('dragstart'));
        fireEvent(target, dragEvent('dragover', 105));
        fireEvent(target, dragEvent('drop'));
        fireEvent(target, dragEvent('dragend'));

        expect(sampler.values).toBe(beforeRef);
        expect(Object.keys(sampler.values)).toEqual(BASELINE);
    });

    test('an inherited row cannot be dropped onto (interleaving with inheritance stays put)', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const child = tree.get(3);
        if (!child) throw new Error('child missing');

        // Node 3's effective rows: [...5 inherited from #2, own `steps`].
        // Dropping own `steps` onto own `steps` would splice, but `steps` is
        // the ONLY own row — there is no own target to move against, and an
        // attempt must leave the tree untouched.
        expect(Object.keys(child.values)).toEqual(['steps']);
        const target = rowOf('seed'); // inherited — not even a drop target
        pinRect(target);
        fireEvent(rowOf('steps'), dragEvent('dragstart'));
        fireEvent(target, dragEvent('dragover', 105)); // handlers never attached on inherited rows
        fireEvent(target, dragEvent('drop'));

        expect(Object.keys(child.values)).toEqual(['steps']);
    });

    test('a committed reorder drop asks reactflow to re-measure the node handles (wires follow the moved rows)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        // Mount itself fires the effect once — discard it so the assertion
        // observes ONLY the reorder's own request.
        updateNodeInternalsSpy.mockClear();

        const target = rowOf('sampler_name');
        pinRect(target);
        fireEvent(rowOf('model'), dragEvent('dragstart'));
        fireEvent(target, dragEvent('dragover', 105));
        fireEvent(target, dragEvent('drop'));
        fireEvent(rowOf('model'), dragEvent('dragend'));

        // EXACTLY one re-measure request, addressed at THIS node ('2'): the
        // effect fires because the display key ORDER changed — the row count
        // stayed identical, proving order tracking (not row-count tracking).
        expect(updateNodeInternalsSpy.mock.calls).toEqual([['2']]);
    });

    test('a no-op self-drop requests NO re-measure (layout signature unchanged)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        updateNodeInternalsSpy.mockClear();

        const target = rowOf('model');
        pinRect(target);
        fireEvent(target, dragEvent('dragstart'));
        fireEvent(target, dragEvent('dragover', 105));
        fireEvent(target, dragEvent('drop'));
        fireEvent(target, dragEvent('dragend'));

        // The self-drop re-renders (edit version bump + rowOrder null→same
        // keys) but the joined order signature is IDENTICAL, so the effect
        // never re-runs — no wasted re-measure churn.
        expect(updateNodeInternalsSpy).not.toHaveBeenCalled();
    });
});

describe('NexusFlowNode value key renaming', () => {
    test('nexusRenameKey: order-preserving rename carrying entries by reference, with identity no-ops', () => {
        const source = { a: { value: 1 }, b: { value: 2 }, c: { value: 3 } };
        const renamed = nexusRenameKey(source, 'b', 'z');
        expect(Object.keys(renamed)).toEqual(['a', 'z', 'c']); // same SLOT, not appended
        expect(renamed.z).toBe(source.b); // entry carried by REFERENCE
        // No-ops keep the record (identity bail): same key, missing old key,
        // already-taken new key (the conflict rule).
        expect(nexusRenameKey(source, 'a', 'a')).toBe(source);
        expect(nexusRenameKey(source, 'ghost', 'z')).toBe(source);
        expect(nexusRenameKey(source, 'a', 'b')).toBe(source);
        expect(Object.keys(source)).toEqual(['a', 'b', 'c']); // source never mutated
    });

    test('OWN row keys are contentEditable; INHERITED row keys stay static', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        // Node 3's own row (`steps`) is renameable...
        expect(screen.getByText('steps').getAttribute('contenteditable')).toBe('true');
        // ...an inherited row's key (`seed`, owned by node 2) is not — its
        // name belongs to the ancestor.
        expect(screen.getByText('seed').getAttribute('contenteditable')).toBeNull();
    });

    test('renaming an own key rewrites node.values order-preservingly (first-class tree data)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        const seedEntry = sampler.values.seed; // capture BEFORE the rename

        const el = screen.getByText('seed'); // the KEY field (value '42' is separate)
        typeInto(el, 'random_seed');
        fireEvent.blur(el);

        expect(Object.keys(sampler.values)).toEqual(['model', 'random_seed', 'prompt', 'sampler_name', 'denoise']);
        expect(sampler.values.random_seed).toBe(seedEntry); // entry object preserved
        expect(sampler.values.seed).toBeUndefined();
        // The card surfaces the rename (fresh row key → re-mounted field).
        expect(screen.getByText('random_seed')).toBeTruthy();
        expect(screen.queryByText('seed')).toBeNull();
    });

    test('Enter renames immediately; Escape reverts the field without writing', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('prompt');
        typeInto(el, 'caption');
        fireEvent.keyDown(el, { key: 'Enter' });
        expect(Object.keys(sampler.values)).toEqual(['model', 'seed', 'caption', 'sampler_name', 'denoise']);

        const denoiseEl = screen.getByText('denoise');
        typeInto(denoiseEl, 'zzzz');
        fireEvent.keyDown(denoiseEl, { key: 'Escape' });
        expect(Object.keys(sampler.values)).toEqual(['model', 'seed', 'caption', 'sampler_name', 'denoise']);
        expect(denoiseEl.textContent).toBe('denoise'); // field text restored
    });

    test('a name CONFLICTING with another key reverts (own AND inherited names count)', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const child = tree.get(3);
        if (!child) throw new Error('child missing');

        // `steps` → `seed`: seed exists only as an INHERITED key — renaming to
        // it would silently shadow, so it is a conflict too.
        const el = screen.getByText('steps');
        typeInto(el, 'seed');
        fireEvent.blur(el);
        expect(Object.keys(child.values)).toEqual(['steps']); // untouched
        expect(el.textContent).toBe('steps'); // reverted

        // `steps` → `denoise`: an INHERITED name via node 2 — still a conflict.
        typeInto(el, 'denoise');
        fireEvent.blur(el);
        expect(Object.keys(child.values)).toEqual(['steps']);
        expect(el.textContent).toBe('steps');
    });

    test('empty or whitespace-only names revert (a key must never be blank)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('seed');
        typeInto(el, '   ');
        fireEvent.blur(el);
        expect(Object.keys(sampler.values)).toEqual(['model', 'seed', 'prompt', 'sampler_name', 'denoise']);
        expect(el.textContent).toBe('seed');
    });
});

describe('NexusFlowNode title editing', () => {
    test('the node title is contentEditable; renaming writes node.name on the live tree node', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const el = screen.getByText('Sampler');
        expect(el.getAttribute('contenteditable')).toBe('true');
        expect(el.classList.contains('nodrag')).toBe(true); // typing never drags the card

        typeInto(el, 'Sampler Pro');
        fireEvent.blur(el);

        expect(sampler.name).toBe('Sampler Pro'); // first-class tree data (json()-ready)
        expect(el.textContent).toBe('Sampler Pro'); // card surface reflects the commit
    });

    test('Enter commits; Escape reverts; blank names revert (a node must be named)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // Enter commits immediately (newline swallowed — single-line field).
        const el = screen.getByText('Sampler');
        typeInto(el, 'Turbo Sampler');
        fireEvent.keyDown(el, { key: 'Enter' });
        expect(sampler.name).toBe('Turbo Sampler');

        // Blank text is not a name — the field reverts to the current name.
        const renamed = screen.getByText('Turbo Sampler');
        typeInto(renamed, '   ');
        fireEvent.blur(renamed);
        expect(sampler.name).toBe('Turbo Sampler');
        expect(renamed.textContent).toBe('Turbo Sampler');

        // Escape stages nothing — the name and the field stay untouched.
        typeInto(renamed, 'Scratch');
        fireEvent.keyDown(renamed, { key: 'Escape' });
        expect(sampler.name).toBe('Turbo Sampler');
        expect(renamed.textContent).toBe('Turbo Sampler');
    });

    test('a title commit bumps the canvas bridge (every card repaints)', () => {
        const tree = buildTree();
        const refreshSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), { version: 0, refresh: refreshSpy, deleteNode: () => {}, removeValue: () => {}, retypeValue: () => {}, ensureHeight: () => {} });

        const el = screen.getByText('Sampler');
        typeInto(el, 'Renamed');
        fireEvent.blur(el);

        expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    test('the title field is CONTENT-SIZED (flex 0 1 auto) — it hugs the text like the value editor', () => {
        // A `1 1 auto` NameBox grabbed 100% of the header's free width the
        // moment editing started; the fix shrinks it to its content (shrink
        // allowed for narrow cards, grow disallowed). jsdom has no layout, so
        // pin the EMITTED Emotion rule instead: render the card, then scan
        // every injected stylesheet for the field's flex declaration.
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
        expect(css).toMatch(/flex:\s*0 1 auto/); // the NameBox rule
        expect(css).not.toMatch(/flex:\s*1 1 auto/); // the old 100%-grab rule is gone
    });
});

describe('NexusFlowNode width restriction', () => {
    test('advance-width constants are pinned (monospace 11px rows / 9px badges at ~0.6em)', () => {
        expect(NEXUS_NODE_CHAR_WIDTH).toBe(6.6);
        expect(NEXUS_NODE_BADGE_CHAR_WIDTH).toBe(5.4);
    });

    test('nexusNodeRequiredWidth: exact header/row cost computations (float-ceil outputs captured)', () => {
        // Header alone: paddings 16 + 'Sampler' (7×6.6) + gap 6 + '#2' (2×6.6).
        expect(nexusNodeRequiredWidth({ name: 'Sampler', idBadge: '#2' }, [])).toBe(82);
        // Same + one 9px extra badge 'extends 7' (9×5.4 + its 6px cluster gap).
        expect(nexusNodeRequiredWidth({ name: 'Sampler', idBadge: '#2', extras: ['extends 7'] }, [])).toBe(136);
        // Cycle badge '⟳ cycle' (6×5.4 + 6 gap) stacks the same way.
        expect(nexusNodeRequiredWidth({ name: 'Sampler', idBadge: '#2', extras: ['⟳ cycle'] }, [])).toBe(126);
        // A row outvotes a small header: 28 + 'seed'(4×6.6) + 6 + 'number'(6×5.4) + 8 + 6 + '42'(2×6.6) + 4.
        expect(nexusNodeRequiredWidth({ name: 'A', idBadge: '#1' }, [{ key: 'seed', badge: 'number', preview: '42' }])).toBe(125);
        // Attribution appends 6 + 'from #2'(7×5.4).
        expect(
            nexusNodeRequiredWidth({ name: 'A', idBadge: '#1' }, [
                { key: 'seed', badge: 'number', preview: '42', attribution: 'from #2' },
            ]),
        ).toBe(168);
        // A LONG title outvotes every row: 16 + 40×6.6 + 6 + 2×6.6.
        expect(
            nexusNodeRequiredWidth({ name: 'n'.repeat(40), idBadge: '#1' }, [{ key: 'a', badge: 'string', preview: 'b' }]),
        ).toBe(300);
        // Collector row: '[]' badge (2×5.4) + JSON payload '["x","y"]' (9×6.6).
        expect(
            nexusNodeRequiredWidth({ name: 'Collector', idBadge: '#3' }, [{ key: 'imgs', badge: '[]', preview: '["x","y"]' }]),
        ).toBe(149);
    });
});

describe('NexusFlowNode multi-input ([] array) rows', () => {
    // Sources 1 ('x') and 2 ('y') both wire INTO node 3's array `imgs`.
    const buildTreeWithCollector = (): NexusTreeInstance => {
        const tree = nexusTree([
            { id: 1, name: 'A', values: { out: 'x' } },
            { id: 2, name: 'B', values: { out: 'y' } },
            { id: 3, name: 'Collector', values: { imgs: [] } },
        ]);
        nexusFlowConnect(tree, { source: 1, sourceKey: 'out', target: 3, targetKey: 'imgs' });
        nexusFlowConnect(tree, { source: 2, sourceKey: 'out', target: 3, targetKey: 'imgs' });
        return tree;
    };

    test('an array-valued entry collects MULTIPLE wires; the row shows the resolved payload + [] badge, read-only', () => {
        const tree = buildTreeWithCollector();
        const collector = tree.get(3);
        if (!collector) throw new Error('collector missing');
        // Tree-side: both wires accumulated in `links`; the local array + scalar link untouched.
        expect(collector.values.imgs.links).toEqual([
            [1, 'out'],
            [2, 'out'],
        ]);
        expect(collector.values.imgs.value).toEqual([]);
        expect(collector.values.imgs.link).toBeNull();

        renderNode('3', adaptNode(tree, '3'));
        // ONE row for the collector (both wires land on the SAME handle row).
        expect(document.querySelectorAll('.react-flow__handle-left')).toHaveLength(1);
        // '[]' badge glued beside the key; preview = JSON of resolved wire values.
        const badge = screen.getByText('[]');
        expect(badge.tagName).toBe('EM');
        expect(screen.getByText('imgs').nextElementSibling?.textContent).toBe('[]');
        const preview = screen.getByText('["x","y"]');
        expect(preview.getAttribute('contenteditable')).toBeNull(); // collectors stay read-only
    });

    test('a wire-free collector shows its OWN array literal', () => {
        const tree = nexusTree([{ id: 3, name: 'Collector', values: { imgs: [] } }]);
        renderNode('3', adaptNode(tree, '3'));
        // Badge '[]' AND preview '[]' (JSON of the empty array) — two distinct elements.
        expect(screen.getAllByText('[]')).toHaveLength(2);
    });
});

describe('NexusFlowNode drag-out value removal', () => {
    /** jsdom has no DataTransfer — the drag handlers only touch these fields. */
    const dataTransferMock = () => ({ effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: vi.fn() });

    /** Real MouseEvent carrying clientX/clientY (drag-over midpoint + boundary math need both). */
    const dragEvent = (type: string, clientX = 0, clientY = 0): MouseEvent => {
        const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
        Object.defineProperty(event, 'dataTransfer', { value: dataTransferMock() });
        return event;
    };

    /** The Row div wrapping a value key (Key span → KeyCluster span → Row div). */
    const rowOf = (key: string): HTMLElement => {
        const row = screen.getByText(key).closest('div');
        if (!row) throw new Error(`row for key '${key}' missing`);
        return row;
    };

    /** Pins the Shell's rect — the card boundary the drag-out test runs against. */
    const pinShellRect = (shell: HTMLElement, rect = { left: 0, top: 0, right: 208, bottom: 266 }) => {
        shell.getBoundingClientRect = () => ({
            ...rect,
            width: rect.right - rect.left,
            height: rect.bottom - rect.top,
            x: rect.left,
            y: rect.top,
            toJSON: () => ({}),
        });
    };

    test('dragging a value OUTSIDE the card arms the removal tooltip (no reorder bar) and dragend removes it from the tree', () => {
        const tree = buildTree();
        const { container } = renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        pinShellRect(container.firstElementChild as HTMLElement);

        // Start dragging `seed`, arm a reorder on `prompt`, then move OFF-card.
        fireEvent(rowOf('seed'), dragEvent('dragstart'));
        fireEvent(rowOf('prompt'), dragEvent('dragover', 100, 105));
        fireEvent(document, dragEvent('dragover', 500, 105)); // clientX 500 > rect.right 208

        // The tooltip announces the removal (and the insertion bar was cleared
        // — dropTarget null, proven by the no-reorder assertion below).
        expect(screen.getByText("Remove value 'seed'")).toBeTruthy();

        // Letting go removes the value from the LIVE tree; the row disappears.
        fireEvent(rowOf('seed'), dragEvent('dragend'));
        expect(Object.keys(sampler.values)).toEqual(['model', 'prompt', 'sampler_name', 'denoise']); // NOT a reorder
        expect(screen.queryByText('seed')).toBeNull();
        expect(document.querySelectorAll('.react-flow__handle-left')).toHaveLength(4);
    });

    test('a drop ON a row after moving off-card does NOT reorder (drop target cleared) — the gesture means removal', () => {
        const tree = buildTree();
        const { container } = renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        pinShellRect(container.firstElementChild as HTMLElement);

        fireEvent(rowOf('seed'), dragEvent('dragstart'));
        const promptRow = rowOf('prompt');
        fireEvent(promptRow, dragEvent('dragover', 100, 105)); // arms before=prompt
        fireEvent(document, dragEvent('dragover', 500, 105)); // off-card → bar cleared, tooltip armed
        fireEvent(promptRow, dragEvent('drop')); // drop has NO armed target → no reorder
        fireEvent(rowOf('seed'), dragEvent('dragend')); // removal commits (last position off-card)

        // Seed is REMOVED, nothing reordered (baseline otherwise intact).
        expect(Object.keys(sampler.values)).toEqual(['model', 'prompt', 'sampler_name', 'denoise']);
    });

    test('moving within the card keeps the reorder working (the document listener never interferes inside the boundary)', () => {
        const tree = buildTree();
        const { container } = renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        pinShellRect(container.firstElementChild as HTMLElement);

        // Drag `denoise` (last row) before `prompt` — a REAL splice target.
        fireEvent(rowOf('denoise'), dragEvent('dragstart'));
        const promptRow = rowOf('prompt');
        promptRow.getBoundingClientRect = () => ({ top: 100, height: NEXUS_NODE_ROW_HEIGHT, bottom: 122, left: 0, right: 208, width: 208, x: 0, y: 100, toJSON: () => ({}) });
        fireEvent(promptRow, dragEvent('dragover', 100, 105)); // upper half → before
        fireEvent(document, dragEvent('dragover', 100, 110)); // INSIDE the card boundary
        expect(screen.queryByText("Remove value 'denoise'")).toBeNull(); // no removal tooltip
        fireEvent(promptRow, dragEvent('drop'));
        fireEvent(rowOf('denoise'), dragEvent('dragend'));

        // The reorder committed and NOTHING was removed.
        expect(Object.keys(sampler.values)).toEqual(['model', 'seed', 'denoise', 'prompt', 'sampler_name']);
    });

    test('the removal is also reported through the canvas bridge (dashboard prunes wires/edges)', () => {
        const tree = buildTree();
        const removeValueSpy = vi.fn();
        const refreshSpy = vi.fn();
        const { container } = renderNode('2', adaptNode(tree, '2'), {
            version: 0,
            refresh: refreshSpy,
            deleteNode: () => {},
            removeValue: removeValueSpy,
            retypeValue: () => {},
            ensureHeight: () => {},
        });
        pinShellRect(container.firstElementChild as HTMLElement);

        fireEvent(rowOf('seed'), dragEvent('dragstart'));
        fireEvent(document, dragEvent('dragover', 500, 105));
        fireEvent(rowOf('seed'), dragEvent('dragend'));

        expect(removeValueSpy).toHaveBeenCalledTimes(1);
        expect(removeValueSpy).toHaveBeenCalledWith('2', 'seed');
        // The entry itself is gone locally even though the spy did no tree work.
        expect(tree.get(2)?.values.seed).toBeUndefined();
    });
});

describe('NexusFlowNode #id menu', () => {
    // `vi.fn()`'s Mock type does not satisfy the bridge's `(id) => void`
    // signature directly — the parameter type keeps the mock honest.
    const bridgeWithDelete = (deleteNode: NexusCanvasBridge['deleteNode']): NexusCanvasBridge => ({
        version: 0,
        refresh: () => {},
        deleteNode,
        removeValue: () => {},
        retypeValue: () => {},
        ensureHeight: () => {},
    });

    test('clicking the #id badge toggles a dropdown containing Delete', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'), bridgeWithDelete(vi.fn()));

        expect(screen.queryByText('Delete')).toBeNull();
        const badge = screen.getByText('#2');
        fireEvent.click(badge);
        expect(screen.getByText('Delete')).toBeTruthy();
        // Toggle closed again via the badge.
        fireEvent.click(badge);
        expect(screen.queryByText('Delete')).toBeNull();
    });

    test('Delete bridges deleteNode with the node id and closes the menu', () => {
        const tree = buildTree();
        const deleteSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), bridgeWithDelete(deleteSpy));

        fireEvent.click(screen.getByText('#2'));
        fireEvent.click(screen.getByText('Delete'));

        expect(deleteSpy).toHaveBeenCalledTimes(1);
        expect(deleteSpy).toHaveBeenCalledWith('2');
        expect(screen.queryByText('Delete')).toBeNull(); // closed by the action
    });

    test('clicking outside closes the menu without deleting', () => {
        const tree = buildTree();
        const deleteSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), bridgeWithDelete(deleteSpy));

        fireEvent.click(screen.getByText('#2'));
        expect(screen.getByText('Delete')).toBeTruthy();
        fireEvent.mouseDown(document.body); // outside the anchor

        expect(screen.queryByText('Delete')).toBeNull();
        expect(deleteSpy).not.toHaveBeenCalled();
    });

    test('canvas-style propagation shields cannot keep the menu open (capture-phase closer)', () => {
        // REGRESSION: React Flow's d3-zoom calls stopImmediatePropagation()
        // on pane mousedowns — a BUBBLE-phase document listener never saw
        // canvas clicks, so the menu stayed open until `#id` was clicked
        // again. The closer is capture-phase: it descends BEFORE any pane
        // shield. Simulate the pane's exact behavior with a bubble-phase
        // stopper on the mousedown target's ancestor chain.
        const tree = buildTree();
        const deleteSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), bridgeWithDelete(deleteSpy));
        const stopper = (event: Event) => event.stopImmediatePropagation();
        document.body.addEventListener('mousedown', stopper); // bubble phase, like d3-zoom's pane
        try {
            fireEvent.click(screen.getByText('#2'));
            expect(screen.getByText('Delete')).toBeTruthy();
            fireEvent.mouseDown(document.body);

            expect(screen.queryByText('Delete')).toBeNull(); // closed DESPITE the shield
            expect(deleteSpy).not.toHaveBeenCalled();
        } finally {
            document.body.removeEventListener('mousedown', stopper);
        }
    });
});

describe('NexusFlowNode cross-card refresh (canvas bridge)', () => {
    // A harness hosting TWO cards over ONE live tree + a REAL version-bumping
    // bridge — the exact wiring `NexusDashboard` provides.
    const HARNESS_IDS = ['1', '2'];
    const Harness = ({ tree }: { tree: NexusTreeInstance }) => {
        // Adapter data per card, memoized ONCE per tree: the effective records'
        // entry REFERENCES are live, so mutations flow through them and only a
        // re-render is needed to surface a new value.
        const dataById = React.useMemo(() => {
            const map: Record<string, NexusFlowNodeData> = {};
            for (const nodeId of HARNESS_IDS) map[nodeId] = adaptNode(tree, nodeId);
            return map;
        }, [tree]);
        const [version, setVersion] = React.useState(0);
        const bridge = React.useMemo<NexusCanvasBridge>(
            () => ({ version, refresh: () => setVersion((v) => v + 1), deleteNode: () => {}, removeValue: () => {}, retypeValue: () => {}, ensureHeight: () => {} }),
            [version],
        );
        return (
            <ReactFlowProvider>
                <NexusCanvasBridgeContext.Provider value={bridge}>
                    {HARNESS_IDS.map((nodeId) => (
                        <NexusFlowNode
                            key={nodeId}
                            {...({ id: nodeId, selected: false, data: dataById[nodeId] } as unknown as NodeProps<NexusFlowNodeData>)}
                        />
                    ))}
                </NexusCanvasBridgeContext.Provider>
            </ReactFlowProvider>
        );
    };

    test('editing a LINKED row repaints the ORIGINAL source card instantly (no hover needed)', () => {
        const tree = buildTree(); // 1: PromptSource(ckpt_name) ← 2: Sampler(model: ['1','ckpt_name'])
        render(<Harness tree={tree} />);

        // Both cards show the wire value — one copy per card.
        expect(screen.getAllByText('sdxl.safetensors')).toHaveLength(2);

        // Edit on the LINKING card: node 2's `model` row (its value cell is the
        // row's third child: [handle-left, cluster, value-cell, handle-right]).
        const modelRow = screen.getByText('model').closest('div') as HTMLElement;
        const field = modelRow.children[2].firstElementChild as HTMLElement;
        expect(field.getAttribute('contenteditable')).toBe('true');
        typeInto(field, 'v2.safetensors');
        fireEvent.blur(field);

        // The ORIGINAL source entry was written (not the linking entry)...
        expect(tree.get(1)?.values.ckpt_name.value).toBe('v2.safetensors');
        expect(tree.get(2)?.values.model.value).toBeUndefined();
        // ...and the SOURCE card repainted WITHOUT hovering: both cards now
        // read the committed value (the bridge version bump reached every card).
        expect(screen.getAllByText('v2.safetensors')).toHaveLength(2);
        expect(screen.queryByText('sdxl.safetensors')).toBeNull();
    });
});

describe('NexusFlowNode "+" add value button', () => {
    test('nexusNewValueKey: first non-conflicting key is base, then base_2, base_3, ...', () => {
        expect(nexusNewValueKey([])).toBe('value');
        expect(nexusNewValueKey(['value'])).toBe('value_2');
        expect(nexusNewValueKey(['value', 'value_2'])).toBe('value_3');
        expect(nexusNewValueKey(['value_2'])).toBe('value'); // base is free — first candidate wins
        expect(nexusNewValueKey(['seed'], 'seed')).toBe('seed_2');
    });

    test('the "+" renders ONLY while hovering, then appends an editable empty-string value', () => {
        const tree = buildTree();
        const { container } = renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // Not hovering → no button in the footer's middle space.
        expect(screen.queryByText('+')).toBeNull();
        fireEvent.mouseEnter(container.firstElementChild as HTMLElement); // the Shell

        const button = screen.getByText('+');
        expect(button.tagName).toBe('BUTTON');
        expect(button.classList.contains('nodrag')).toBe(true); // never starts a card drag
        fireEvent.click(button);

        // The live tree gained the value (json()-ready); the card re-rendered.
        expect(Object.keys(sampler.values)).toEqual(['model', 'seed', 'prompt', 'sampler_name', 'denoise', 'value']);
        expect(sampler.values.value).toEqual({ value: '', link: null, type: 'string' });
        // The new OWN row: renameable key + editable (string) value cell.
        const keyEl = screen.getByText('value');
        expect(keyEl.getAttribute('contenteditable')).toBe('true');
        expect(keyEl.nextElementSibling?.textContent).toBe('string');
        // One row per value: six left handles (the footer carries no count).
        expect(document.querySelectorAll('.react-flow__handle-left')).toHaveLength(6);
    });

    test('repeated adds generate non-conflicting names (value, value_2) without clobbering', () => {
        const tree = buildTree();
        const { container } = renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        fireEvent.mouseEnter(container.firstElementChild as HTMLElement);
        fireEvent.click(screen.getByText('+'));
        fireEvent.click(screen.getByText('+'));

        expect(Object.keys(sampler.values)).toEqual([
            'model',
            'seed',
            'prompt',
            'sampler_name',
            'denoise',
            'value',
            'value_2',
        ]);
        // Seven rows now (one handle per row — the footer carries no count).
        expect(document.querySelectorAll('.react-flow__handle-left')).toHaveLength(7);
        // Both new rows render their auto keys.
        expect(screen.getByText('value')).toBeTruthy();
        expect(screen.getByText('value_2')).toBeTruthy();
    });

    test('an append asks the bridge to GROW a pinned wrapper to the new content floor', () => {
        // A resize-pinned wrapper shorter than header + rows + footer would
        // leave the appended row outside the card boundary — the card emits
        // the exact floor the dashboard must raise the wrapper to. Node 2 has
        // 5 rows: the append raises the floor to nexusNodeContentHeight(6).
        const tree = buildTree();
        const ensureSpy = vi.fn();
        const { container } = renderNode('2', adaptNode(tree, '2'), {
            version: 0,
            refresh: () => {},
            deleteNode: () => {},
            removeValue: () => {},
            retypeValue: () => {},
            ensureHeight: ensureSpy,
        });

        fireEvent.mouseEnter(container.firstElementChild as HTMLElement);
        fireEvent.click(screen.getByText('+'));

        expect(ensureSpy).toHaveBeenCalledTimes(1);
        expect(ensureSpy).toHaveBeenCalledWith('2', nexusNodeContentHeight(6)); // = 182
        fireEvent.click(screen.getByText('+'));
        expect(ensureSpy).toHaveBeenCalledTimes(2);
        expect(ensureSpy).toHaveBeenNthCalledWith(2, '2', nexusNodeContentHeight(7)); // 204
    });
});

describe('NexusFlowNode value type changing (badge dropdown)', () => {
    /** The badge anchor span wrapping a row key's type badge. */
    const badgeAnchorOf = (key: string): HTMLElement => {
        const anchor = screen.getByText(key).nextElementSibling as HTMLElement | null;
        if (!anchor) throw new Error(`badge anchor for key '${key}' missing`);
        return anchor;
    };

    /** Opens a row's type dropdown by clicking its badge. */
    const openTypeMenu = (key: string): HTMLElement => {
        const anchor = badgeAnchorOf(key);
        fireEvent.click(anchor.firstElementChild as HTMLElement); // the EM badge
        return anchor;
    };

    test('nexusCoerceValueForType: the deterministic coercion pins', () => {
        const selectEntry = { value: 'euler', link: null, type: 'select' as const, options: ['euler', 'lms'] };

        // → any: IDENTITY — the wildcard takes anything and outputs anything,
        // so the value passes through verbatim (undefined included).
        expect(nexusCoerceValueForType('euler', 'any', selectEntry)).toBe('euler');
        expect(nexusCoerceValueForType(42, 'any', selectEntry)).toBe(42);
        expect(nexusCoerceValueForType({ a: 1 }, 'any', selectEntry)).toEqual({ a: 1 });
        expect(nexusCoerceValueForType(undefined, 'any', selectEntry)).toBeUndefined();
        // → number: unary + (numberEnsures); non-numeric/falsy → 0, booleans → 1/0.
        expect(nexusCoerceValueForType('42', 'number', selectEntry)).toBe(42);
        expect(nexusCoerceValueForType('-3.5', 'number', selectEntry)).toBe(-3.5);
        expect(nexusCoerceValueForType('a fox', 'number', selectEntry)).toBe(0);
        expect(nexusCoerceValueForType(true, 'number', selectEntry)).toBe(1);
        // → string: String(value); null/undefined → ''.
        expect(nexusCoerceValueForType(42, 'string', selectEntry)).toBe('42');
        expect(nexusCoerceValueForType(true, 'string', selectEntry)).toBe('true');
        expect(nexusCoerceValueForType(undefined, 'string', selectEntry)).toBe('');
        // → boolean: truthiness — the STRING 'false' is non-empty → true
        // (documented caveat, not a parse).
        expect(nexusCoerceValueForType(0, 'boolean', selectEntry)).toBe(false);
        expect(nexusCoerceValueForType('', 'boolean', selectEntry)).toBe(false);
        expect(nexusCoerceValueForType('false', 'boolean', selectEntry)).toBe(true);
        expect(nexusCoerceValueForType(1, 'boolean', selectEntry)).toBe(true);
        // → eval: a script is source TEXT — same deterministic rule as → string
        // (String(value); null/undefined → ''), no execution at this point.
        expect(nexusCoerceValueForType(42, 'eval', selectEntry)).toBe('42');
        expect(nexusCoerceValueForType(true, 'eval', selectEntry)).toBe('true');
        expect(nexusCoerceValueForType(undefined, 'eval', selectEntry)).toBe('');
        // → select: a value outside the options falls back to the FIRST option.
        expect(nexusCoerceValueForType('euler', 'select', selectEntry)).toBe('euler');
        expect(nexusCoerceValueForType(99, 'select', selectEntry)).toBe('euler');
    });

    test("nexusValueTypeChoices: every kind incl. the 'any' wildcard, plus select only when options exist", () => {
        expect(nexusValueTypeChoices({ value: 42, link: null, type: 'number' })).toEqual([
            'string',
            'number',
            'boolean',
            'eval',
            'any',
        ]);
        expect(nexusValueTypeChoices({ value: 'x', link: null, type: 'select', options: ['x', 'y'] })).toEqual([
            'string',
            'number',
            'boolean',
            'eval',
            'any',
            'select',
        ]);
        expect(nexusValueTypeChoices({ value: 'x', link: null, type: 'select', options: [] })).toEqual([
            'string',
            'number',
            'boolean',
            'eval',
            'any',
        ]);
    });

    test('every non-collector badge is clickable with a hint (undeclared reads any); collector badges are inert', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const seedBadge = badgeAnchorOf('seed').firstElementChild as HTMLElement;
        expect(seedBadge.getAttribute('title')).toBe('Change value type');

        // An untyped row: an object payload carries no primitive type → the
        // badge reads the wildcard 'any', which IS clickable (the user can
        // declare a kind, or keep 'any').
        const untyped = nexusTree([{ id: 7, name: 'Raw', values: { payload: { value: { a: 1 } } } }]);
        const { unmount: unmountRaw } = renderNode('7', adaptNode(untyped, '7'));
        const anchor = badgeAnchorOf('payload');
        const badge = anchor.firstElementChild as HTMLElement;
        expect(badge.textContent).toBe('any');
        expect(badge.getAttribute('title')).toBe('Change value type');
        fireEvent.click(badge);
        // The dropdown opened: 'any' is check-marked (its effective type) and
        // every kind except select is offered (no options on the entry).
        const menu = anchor.children[1] as HTMLElement;
        expect([...menu.children].map((el) => el.textContent)).toEqual([
            'string',
            'number',
            'boolean',
            'eval',
            '✓ any',
        ]);
        unmountRaw();

        // A collector ('[]') row: array-valued entries have no scalar kind.
        const collector = nexusTree([{ id: 8, name: 'Collector', values: { imgs: [] } }]);
        renderNode('8', adaptNode(collector, '8'));
        const cAnchor = badgeAnchorOf('imgs');
        const cBadge = cAnchor.firstElementChild as HTMLElement;
        expect(cBadge.textContent).toBe('[]');
        expect(cBadge.getAttribute('title')).toBeNull();
        fireEvent.click(cBadge);
        expect(cAnchor.children).toHaveLength(1); // no dropdown opened
    });

    test('an own row type change mutates the entry in place and re-renders (number → string)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        const entry = sampler.values.seed;

        const anchor = openTypeMenu('seed');
        // The dropdown is the anchor's second child (the badge EM is first):
        // the current type check-marked, all scalar kinds listed.
        const menu = anchor.children[1] as HTMLElement;
        expect(menu.tagName).toBe('DIV');
        expect([...menu.children].map((el) => el.textContent)).toEqual(['string', '✓ number', 'boolean', 'eval', 'any']);
        fireEvent.click(within(menu).getByText('string'));

        // In-place mutation: SAME entry object, coerced value, badge re-rendered.
        expect(sampler.values.seed).toBe(entry);
        expect(sampler.values.seed).toEqual({ value: '42', link: null, type: 'string' });
        expect(badgeAnchorOf('seed').firstElementChild?.textContent).toBe('string');
        expect(badgeAnchorOf('seed').children).toHaveLength(1); // menu closed by the pick
    });

    test('number → eval reinterprets the value as script source text (String coercion, no execution)', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // The dropdown lists eval as a normal scalar kind for typed rows.
        const anchor = openTypeMenu('seed');
        const menu = anchor.children[1] as HTMLElement;
        expect(within(menu).queryByText('eval')).not.toBeNull();
        fireEvent.click(within(menu).getByText('eval'));

        // String-coerced value 42 → '42'; the row flips to an editable text
        // field (script source edits inline), badge follows.
        expect(sampler.values.seed).toEqual({ value: '42', link: null, type: 'eval' });
        expect(badgeAnchorOf('seed').firstElementChild?.textContent).toBe('eval');
        const seedRow = screen.getByText('seed').closest('div') as HTMLElement;
        const seedField = seedRow.children[2].firstElementChild as HTMLElement;
        expect(seedField.getAttribute('contenteditable')).toBe('true');
    });

    test('number → boolean converts the value cell into the switch; boolean → string back into the text editor', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // seed 42 → boolean: coerced value true; the row's 3rd child is the
        // toggle cell ("[✓] true") — not a text field, but click-flippable.
        fireEvent.click(within(openTypeMenu('seed')).getByText('boolean'));
        expect(sampler.values.seed).toEqual({ value: true, link: null, type: 'boolean' });
        const seedRow = screen.getByText('seed').closest('div') as HTMLElement;
        expect(seedRow.children[2].textContent).toBe('[✓] true');
        expect(seedRow.children[2].getAttribute('contenteditable')).toBeNull();
        // The freshly converted switch works: one click flips it to false
        // (row-scoped query — denoise is a '[✓] true' switch too).
        fireEvent.click(within(seedRow).getByRole('switch', { name: '[✓] true' }));
        expect(sampler.values.seed).toEqual({ value: false, link: null, type: 'boolean' });

        // denoise (own boolean true) → string: value 'true', and the row's
        // value cell becomes the editable ValueCell → EditableBox nesting.
        fireEvent.click(within(openTypeMenu('denoise')).getByText('string'));
        expect(sampler.values.denoise).toEqual({ value: 'true', link: null, type: 'string' });
        const denoiseRow = screen.getByText('denoise').closest('div') as HTMLElement;
        const denoiseField = denoiseRow.children[2].firstElementChild as HTMLElement;
        expect(denoiseField.textContent).toBe('true');
        expect(denoiseField.getAttribute('contenteditable')).toBe('true');
    });

    test('a select row lists select among its choices; converting away drops its options', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const anchor = openTypeMenu('sampler_name');
        const menu = anchor.children[1] as HTMLElement;
        expect([...menu.children].map((el) => el.textContent)).toEqual([
            'string',
            'number',
            'boolean',
            'eval',
            'any',
            '✓ select',
        ]);
        fireEvent.click(within(menu).getByText('string'));

        // `options` only mean anything to a select — converting away drops them
        // (their presence would make nexusNodeValue imply 'select' again).
        expect(sampler.values.sampler_name).toEqual({ value: 'euler', link: null, type: 'string' });
        expect('options' in sampler.values.sampler_name).toBe(false);
    });

    test('changing an INHERITED row materializes an override on the child only (+ badge follows)', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const child = tree.get(3);
        const parent = tree.get(2);
        if (!child || !parent) throw new Error('child or parent missing');

        // Five inherited attributions before the change.
        expect(screen.getAllByText('from #2')).toHaveLength(5);
        fireEvent.click(within(openTypeMenu('seed')).getByText('string'));

        // Java-style override on the child (coerced value), ancestor untouched.
        expect(child.values.seed).toEqual({ value: '42', link: null, type: 'string' });
        expect(parent.values.seed).toEqual({ value: 42, link: null, type: 'number' });
        // The structural snapshot was re-pointed at the override: the row is
        // now OWN — badge follows the new type and the attribution disappears.
        expect(badgeAnchorOf('seed').firstElementChild?.textContent).toBe('string');
        expect(screen.getAllByText('from #2')).toHaveLength(4);
    });

    test('changing a LINKED row NEVER propagates to the source — an incompatible pick BREAKS the link locally', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const source = tree.get(1);
        const sampler = tree.get(2);
        if (!source || !sampler) throw new Error('source or sampler missing');

        // Node 2's `model` row wires to node 1's ckpt_name (a string). Picking
        // 'number' makes the wire string→number = INCOMPATIBLE: the link
        // BREAKS on THIS node and the source stays exactly as declared.
        fireEvent.click(within(openTypeMenu('model')).getByText('number'));

        // The OTHER node is untouched (no cross-node propagation).
        expect(source.values.ckpt_name).toEqual({ value: 'sdxl.safetensors', link: null, type: 'string' });
        // The row is now a plain LOCAL entry: link nulled, type retargeted,
        // fallback value = the coerced DISPLAY text ('sdxl.safetensors' is
        // not numeric → numberEnsures' 0).
        expect(sampler.values.model).toEqual({ value: 0, link: null, type: 'number' });
        // The row became a local number row: badge follows, value cell is editable.
        expect(badgeAnchorOf('model').firstElementChild?.textContent).toBe('number');
        const modelRow = screen.getByText('model').closest('div') as HTMLElement;
        const modelField = modelRow.children[2].firstElementChild as HTMLElement;
        expect(modelField.textContent).toBe('0');
        expect(modelField.getAttribute('contenteditable')).toBe('true');
    });

    test('changing a LINKED eval row to number KEEPS the wire (eval is the universal wildcard) — source untouched', () => {
        const tree = nexusTree([
            { id: 1, name: 'ScriptSource', values: { formula: { value: 'steps * 2', type: 'eval' } } },
            { id: 2, name: 'ScriptConsumer', values: { input: ['1', 'formula'] } },
        ]);
        renderNode('2', adaptNode(tree, '2'));
        const source = tree.get(1);
        const consumer = tree.get(2);
        if (!source || !consumer) throw new Error('source or consumer missing');

        // eval-eval wired; picking 'number' makes it number-eval — the eval
        // wildcard keeps the wire ALIVE while the new type rides as the local
        // fallback declaration.
        fireEvent.click(within(openTypeMenu('input')).getByText('number'));

        // No propagation: the source eval entry is untouched.
        expect(source.values.formula).toEqual({ value: 'steps * 2', link: null, type: 'eval' });
        // The link SURVIVES; the local entry gained the picked type + coerced
        // fallback ('steps * 2' is not numeric → 0), which shows only if the
        // wire is later removed.
        expect(consumer.values.input).toEqual({ value: 0, link: ['1', 'formula'], type: 'number' });
        // The row still displays the FLOWING wire: eval badge + script preview.
        expect(badgeAnchorOf('input').firstElementChild?.textContent).toBe('eval');
        const inputRow = screen.getByText('input').closest('div') as HTMLElement;
        expect(inputRow.children[2].firstElementChild?.textContent).toBe('steps * 2');
    });

    test('changing an INHERITED linked row breaks the link on the OVERRIDE only — the ancestor keeps its wire', () => {
        // Node 2 carries the wire (model → 1:ckpt_name); node 3 EXTENDS 2 and
        // inherits the linked row.
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const parent = tree.get(2);
        const child = tree.get(3);
        if (!parent || !child) throw new Error('parent or child missing');

        fireEvent.click(within(openTypeMenu('model')).getByText('number'));

        // The override on the CHILD is typed + unwired (incompatible)…
        expect(child.values.model).toEqual({ value: 0, link: null, type: 'number' });
        // …while the ANCESTOR's linked entry is byte-identical (Java-style
        // override — inheritance never leaks writes upward).
        expect(parent.values.model).toEqual({ value: undefined, link: ['1', 'ckpt_name'] });
        // The child's row is an OWN local number row now (its attribution is
        // gone — the other four inherited rows still show theirs).
        expect(screen.getAllByText('from #2')).toHaveLength(4);
    });

    test('picking the CURRENT type is a no-op close; click-outside and Escape close without changing', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        // No-op pick on the check-marked current type.
        let anchor = openTypeMenu('seed');
        fireEvent.click(within(anchor).getByText('✓ number'));
        expect(sampler.values.seed).toEqual({ value: 42, link: null, type: 'number' });
        expect(badgeAnchorOf('seed').children).toHaveLength(1);

        // Click-outside closes (capture-phase document listener).
        anchor = openTypeMenu('seed');
        expect(anchor.children).toHaveLength(2);
        fireEvent.mouseDown(document.body);
        expect(badgeAnchorOf('seed').children).toHaveLength(1);
        expect(sampler.values.seed.type).toBe('number');

        // Escape closes too.
        anchor = openTypeMenu('seed');
        expect(anchor.children).toHaveLength(2);
        fireEvent.keyDown(document, { key: 'Escape' });
        expect(badgeAnchorOf('seed').children).toHaveLength(1);
        expect(sampler.values.seed.type).toBe('number');
    });

    test('picking any on a TYPED row keeps its verbatim value (identity coercion) and rewrites only the type', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        const entry = sampler.values.seed;

        // seed is number 42; 'any' takes anything / outputs anything, so NO
        // reinterpreting happens — the value stays 42 (not '42', not 42.0...).
        fireEvent.click(within(openTypeMenu('seed')).getByText('any'));
        expect(sampler.values.seed).toBe(entry); // in-place mutation
        expect(sampler.values.seed).toEqual({ value: 42, link: null, type: 'any' });
        expect(badgeAnchorOf('seed').firstElementChild?.textContent).toBe('any');
        expect(badgeAnchorOf('seed').children).toHaveLength(1); // menu closed by the pick
    });

    test('picking any on an UNDECLARED row is a no-op close (its effective type IS any)', () => {
        const tree = nexusTree([{ id: 7, name: 'Raw', values: { payload: { value: { a: 1 } } } }]);
        renderNode('7', adaptNode(tree, '7'));
        const raw = tree.get(7);
        if (!raw) throw new Error('raw missing');
        const entry = raw.values.payload;

        // The entry carries NO type key; re-selecting its effective wildcard
        // must close the dropdown WITHOUT writing anything (no `type: 'any'`
        // key materializes — an undeclared 'any' is already 'any').
        const anchor = openTypeMenu('payload');
        fireEvent.click(within(anchor).getByText('✓ any'));
        expect(raw.values.payload).toBe(entry); // same object, untouched
        expect(raw.values.payload).toEqual({ value: { a: 1 }, link: null });
        expect('type' in raw.values.payload).toBe(false); // no type key appeared
    });

    test('picking a kind on an UNDECLARED row DECLARES it locally (value coerced per the kind)', () => {
        const tree = nexusTree([{ id: 7, name: 'Raw', values: { payload: { value: { a: 1 } } } }]);
        renderNode('7', adaptNode(tree, '7'));
        const raw = tree.get(7);
        if (!raw) throw new Error('raw missing');

        // 'string' on an object payload: String({a:1}) → '[object Object]'
        // (the string coercion rule), type rewritten from the wildcard.
        fireEvent.click(within(openTypeMenu('payload')).getByText('string'));
        expect(raw.values.payload).toEqual({ value: '[object Object]', link: null, type: 'string' });
        expect(badgeAnchorOf('payload').firstElementChild?.textContent).toBe('string');
    });

    test('retargeting a LINKED row to any KEEPS the wire (any is the universal wildcard) — source untouched', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const source = tree.get(1);
        const sampler = tree.get(2);
        if (!source || !sampler) throw new Error('source or sampler missing');

        // Node 2's `model` row wires to node 1's ckpt_name (a string). Picking
        // 'any' accepts the string payload — the wire STAYS ALIVE and the
        // verbatim display value rides as the local fallback.
        fireEvent.click(within(openTypeMenu('model')).getByText('any'));

        // No propagation: the source entry is exactly as declared.
        expect(source.values.ckpt_name).toEqual({ value: 'sdxl.safetensors', link: null, type: 'string' });
        // Link KEPT; value identity-coerced (mirror rows display the SOURCE's value).
        expect(sampler.values.model).toEqual({ value: 'sdxl.safetensors', link: ['1', 'ckpt_name'], type: 'any' });
        // The row still displays the FLOWING wire: string badge + source text.
        expect(badgeAnchorOf('model').firstElementChild?.textContent).toBe('string');
        expect(screen.getByText('sdxl.safetensors')).not.toBeNull();
    });

    test('a type change bumps the canvas bridge (wire compatibility + other cards\u2019 badges changed)', () => {
        const tree = buildTree();
        const refreshSpy = vi.fn();
        const retypeSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), {
            version: 0,
            refresh: refreshSpy,
            deleteNode: () => {},
            removeValue: () => {},
            retypeValue: retypeSpy,
            ensureHeight: () => {},
        });

        fireEvent.click(within(openTypeMenu('seed')).getByText('boolean'));
        expect(refreshSpy).toHaveBeenCalledTimes(1);
        // The dashboard-owned half: sweep OTHER nodes' consumer wires FROM
        // this value + prune the dead canvas edges.
        expect(retypeSpy).toHaveBeenCalledTimes(1);
        expect(retypeSpy).toHaveBeenCalledWith('2', 'seed', 'boolean');
    });
});

// ── LINKED eval DECLARATION PRECEDENCE ───────────────────────────────────────
// A linked row normally MIRRORS its source (badge + value follow the resolved
// terminal). THE EXCEPTION: a linked row whose OWN type is `eval` keeps its
// declaration — a data wire cannot be "displayed" through a script, so the row
// shows/edits its OWN script, stays badged `eval`, and treats the wire as its
// `input` (see LINKED ROWS / DECLARATION PRECEDENCE in nexus-flow-node.tsx).
// This is the "connect a number to an eval and the eval flips to number" bug.
describe('NexusFlowNode linked eval declaration precedence', () => {
    /** The badge anchor span wrapping a row key's type badge. */
    const badgeAnchorOf = (key: string): HTMLElement => {
        const anchor = screen.getByText(key).nextElementSibling as HTMLElement | null;
        if (!anchor) throw new Error(`badge anchor for key '${key}' missing`);
        return anchor;
    };

    // Node 2's `out` is DECLARED `eval` (a script) AND wired to node 1's
    // `seed` (a NUMBER 10) — the exact shape the user reported: a number feeds
    // an eval. Before the fix the row mirrored the source and the badge flipped
    // to `number`; after it, the row keeps `eval`.
    const buildTreeWithWiredEval = (): NexusTreeInstance =>
        nexusTree([
            { id: 1, name: 'Numbers', values: { seed: { value: 10, type: 'number' } } },
            { id: 2, name: 'Halver', values: { out: { value: 'return input / 2', type: 'eval', link: ['1', 'seed'] } } },
        ]);

    test('a linked eval row keeps its OWN eval badge — a number source NEVER flips it to number', () => {
        renderNode('2', adaptNode(buildTreeWithWiredEval(), '2'));

        // The badge is the row's OWN declared 'eval' (not the source's 'number').
        const badge = badgeAnchorOf('out').firstElementChild as HTMLElement;
        expect(badge.textContent).toBe('eval');
        expect(screen.queryByText('number')).toBeNull(); // no number badge on this card

        // The value cell shows the row's OWN script — NOT the wire's '10'.
        const field = screen.getByText('return input / 2');
        expect(screen.queryByText('10')).toBeNull();
        expect(field.getAttribute('contenteditable')).toBe('true'); // the script edits inline
    });

    test('a MIRROR (no-type) linked row still follows the SOURCE — the fix is eval-only', () => {
        // A linked row with NO own type still mirrors: badge + value follow the
        // resolved source. This pins the precedence as the `eval` EXCEPTION,
        // not "any declared type" (a declared `number` consumer would otherwise
        // break the existing mirror behavior every other test relies on).
        const tree = nexusTree([
            { id: 1, name: 'Numbers', values: { seed: { value: 10, type: 'number' } } },
            { id: 2, name: 'MirrorConsumer', values: { in: ['1', 'seed'] } },
        ]);
        renderNode('2', adaptNode(tree, '2'));

        const badge = badgeAnchorOf('in').firstElementChild as HTMLElement;
        expect(badge.textContent).toBe('number'); // the SOURCE's kind, not its own
        // The mirror row displays + edits the SOURCE value (10) — not a script.
        const field = screen.getByText('10');
        expect(field.getAttribute('contenteditable')).toBe('true');
        expect(screen.queryByText('return')).toBeNull();
    });

    test('editing a linked eval row writes its OWN script — the wired source is never touched', () => {
        const tree = buildTreeWithWiredEval();
        const source = tree.get(1);
        const halver = tree.get(2);
        if (!source || !halver) throw new Error('node missing');
        renderNode('2', adaptNode(tree, '2'));

        // The row's OWN entry (value + link + type all on node 2, not pure ref):
        // commitValue — not commitLinkedValue — is what a declaration-precedence
        // eval row uses, so the source stays the wire's `input`.
        const entry = halver.values.out;
        const field = screen.getByText('return input / 2');
        typeInto(field, 'return input / 4');
        fireEvent.blur(field);

        // The script committed to the OWN entry in place (eval stays eval).
        expect(halver.values.out).toBe(entry);
        expect(halver.values.out).toEqual({ value: 'return input / 4', link: ['1', 'seed'], type: 'eval' });
        // The SOURCE node is untouched — the wire FEEDS the script, never written.
        expect(source.values.seed).toEqual({ value: 10, link: null, type: 'number' });

        // Resolution seam: the wire's RESOLVED value (10) feeds the script's
        // `input` — `return input / 4` computes 2.5 (not the literal row value).
        expect(nexusNodeValueEval(halver.values.out, source.values.seed.value)).toBe(2.5);
    });
});

describe('NexusFlowNode boolean value toggle', () => {
    // LINKED boolean fixture: node 2's `flag` wires to node 1's `enabled` —
    // the linking card's row resolves the TERMINAL boolean and must toggle
    // the ORIGINAL source entry (never the pure reference entry).
    const buildTreeWithLinkedToggle = (): NexusTreeInstance =>
        nexusTree([
            { id: 1, name: 'Flags', values: { enabled: true } },
            { id: 2, name: 'Gate', values: { flag: ['1', 'enabled'] } },
        ]);

    test('a boolean row renders the switch (role + checked state + exact text) inside the value cell', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));

        const toggle = screen.getByRole('switch');
        expect(toggle.textContent).toBe('[✓] true'); // denoise: true
        expect(toggle.getAttribute('aria-checked')).toBe('true');
        // The switch sits in the row's value cell (3rd child), nested one
        // level like the editable field — the row child sequence is intact.
        const row = screen.getByText('denoise').closest('div') as HTMLElement;
        expect(row.children[2].firstElementChild).toBe(toggle);
    });

    test('clicking an OWN boolean row flips the live entry in place — and re-flips back', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');
        const entry = sampler.values.denoise; // capture BEFORE the toggle

        fireEvent.click(screen.getByRole('switch', { name: '[✓] true' }));
        expect(sampler.values.denoise).toBe(entry); // own entry mutated IN PLACE
        expect(sampler.values.denoise).toEqual({ value: false, link: null, type: 'boolean' });
        expect(screen.getByRole('switch').textContent).toBe('[ ] false');
        expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('false');

        // Second click flips back to true.
        fireEvent.click(screen.getByRole('switch', { name: '[ ] false' }));
        expect(sampler.values.denoise.value).toBe(true);
        expect(screen.getByRole('switch').textContent).toBe('[✓] true');
    });

    test('toggling an INHERITED boolean row materializes an override on the child only', () => {
        const tree = buildTreeWithChild();
        renderNode('3', adaptNode(tree, '3'));
        const child = tree.get(3);
        const parent = tree.get(2);
        if (!child || !parent) throw new Error('child or parent missing');

        expect(child.values.denoise).toBeUndefined(); // no OWN entry before the flip
        fireEvent.click(screen.getByRole('switch', { name: '[✓] true' }));

        // Java-style override on the child (type carried), ancestor untouched.
        expect(child.values.denoise).toEqual({ value: false, link: null, type: 'boolean' });
        expect(parent.values.denoise.value).toBe(true);
        expect(screen.getByRole('switch').textContent).toBe('[ ] false');
    });

    test('toggling a LINKED boolean row writes the TERMINAL source — the linking entry stays a pure reference', () => {
        const tree = buildTreeWithLinkedToggle();
        renderNode('2', adaptNode(tree, '2'));
        const flags = tree.get(1);
        const gate = tree.get(2);
        if (!flags || !gate) throw new Error('flags or gate missing');
        const flagEntry = gate.values.flag; // capture the LINK REFERENCE entry

        // The linking card shows the boolean switch for the terminal value.
        fireEvent.click(screen.getByRole('switch', { name: '[✓] true' }));

        expect(flags.values.enabled.value).toBe(false); // ORIGINAL source flipped
        expect(gate.values.flag).toBe(flagEntry); // linking entry untouched…
        expect(gate.values.flag).toEqual({ value: undefined, link: ['1', 'enabled'] }); // …still the pure ref
        expect(screen.getByRole('switch').textContent).toBe('[ ] false');
    });

    test('a toggle click bumps the canvas bridge (the source / consumers must repaint)', () => {
        const tree = buildTreeWithLinkedToggle();
        const refreshSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), {
            version: 0,
            refresh: refreshSpy,
            deleteNode: () => {},
            removeValue: () => {},
            retypeValue: () => {},
            ensureHeight: () => {},
        });

        fireEvent.click(screen.getByRole('switch'));
        expect(refreshSpy).toHaveBeenCalledTimes(1);
    });
});

describe('NexusFlowNode bypass eye (header)', () => {
    /** The header's left cluster (title + eye), located through the title. */
    const headerLeftOf = (): HTMLElement => {
        const name = screen.getByText('Sampler'); // fixture node 2's title
        const cluster = name.parentElement as HTMLElement;
        if (!cluster) throw new Error('header left cluster missing');
        return cluster;
    };

    test('the eye renders NEXT TO the node title inside one left cluster, unpressed by default', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));

        const eye = screen.getByRole('button');
        const cluster = headerLeftOf();
        // DOM: [EditableName, BypassEye] — glued, nothing else in the cluster.
        expect(cluster.children).toHaveLength(2);
        expect(cluster.children[0].textContent).toBe('Sampler');
        expect(cluster.children[1]).toBe(eye);
        // The eye is the @rightless/icons EyeIcon now (svg[data-icon="eye"]) —
        // no text glyph rides in the button.
        expect(eye.textContent).toBe('');
        expect(eye.querySelector('svg[data-icon="eye"]')).not.toBeNull();
        expect(eye.getAttribute('aria-pressed')).toBe('false');
        expect(eye.getAttribute('title')).toBe('Bypass node — outputs pass the input link through');
        expect(eye.classList.contains('nodrag')).toBe(true); // never starts a card drag
    });

    test('clicking the eye flips meta.bypassed on the live tree node — and back', () => {
        const tree = buildTree();
        renderNode('2', adaptNode(tree, '2'));
        const sampler = tree.get(2);
        if (!sampler) throw new Error('sampler missing');

        const eye = screen.getByRole('button');
        fireEvent.click(eye);
        expect(sampler.meta).toEqual({ bypassed: true }); // first-class tree data (json()-ready)
        expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button').getAttribute('title')).toBe(
            'Node bypassed — outputs pass the input link through (click to re-enable)',
        );

        fireEvent.click(screen.getByRole('button'));
        expect(sampler.meta.bypassed).toBe(false);
        expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('false');
    });

    test('a pre-bypassed tree renders the eye pressed and the card dimmed', () => {
        const tree = nexusTree([{ id: 2, name: 'Sampler', values: { seed: 42 }, meta: { bypassed: true } }]);
        const { container } = renderNode('2', adaptNode(tree, '2'));
        expect(screen.getByRole('button').getAttribute('aria-pressed')).toBe('true');
        // The Shell's opacity rule (0.55) is prop-driven through Emotion —
        // pin the EMITTED stylesheet (jsdom has no layout engine).
        const css = [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n');
        expect(css).toMatch(/opacity:\s*0\.55/);
        expect(container.firstElementChild).toBeTruthy();
    });

    test('an eye click bumps the canvas bridge (every card resolving THROUGH this node re-routes)', () => {
        const tree = buildTree();
        const refreshSpy = vi.fn();
        renderNode('2', adaptNode(tree, '2'), {
            version: 0,
            refresh: refreshSpy,
            deleteNode: () => {},
            removeValue: () => {},
            retypeValue: () => {},
            ensureHeight: () => {},
        });

        fireEvent.click(screen.getByRole('button'));
        expect(refreshSpy).toHaveBeenCalledTimes(1);
    });

    test('a consumer row RESOLVES THROUGH a bypassed node — shows/edits the passthrough source value', () => {
        // 1.out ('raw') → 2.in ; C's `payload` links to 2's LOCAL `product`.
        // Bypassed 2 does no work: the consumer receives the value 2 consumed.
        const tree = nexusTree([
            { id: 1, name: 'Source', values: { out: { value: 'raw', type: 'string' } } },
            {
                id: 2,
                name: 'Passthrough',
                values: { in: ['1', 'out'], product: { value: 'staged', type: 'string' } },
                meta: { bypassed: true },
            },
            { id: 3, name: 'Consumer', values: { payload: ['2', 'product'] } },
        ]);
        renderNode('3', adaptNode(tree, '3'));

        // The row shows node 1's value — node 2's local 'staged' is skipped.
        const el = screen.getByText('raw');
        expect(screen.queryByText('staged')).toBeNull();
        typeInto(el, 'edited');
        fireEvent.blur(el);

        // The commit lands on the passthrough SOURCE (node 1) — node 2 stays
        // untouched (its local value is parked for when the eye re-enables).
        expect(tree.get(1)?.values.out.value).toBe('edited');
        expect(tree.get(2)?.values.product.value).toBe('staged');
    });

    test('the bypass eye adds its advance to the header width budget', () => {
        // Control: without any control arg the legacy pins hold; with the text
        // path, the cluster gap (4) + the glyph advance (2 code units × 6.6) add up.
        expect(nexusNodeRequiredWidth({ name: 'Sampler', idBadge: '#2' }, [])).toBe(82);
        // 16 + 'Sampler'(7×6.6=46.2) + (4 + '👁'(2×6.6=13.2)) + 6 + '#2'(2×6.6=13.2) = 98.6 → 99
        expect(nexusNodeRequiredWidth({ name: 'Sampler', idBadge: '#2', control: '👁' }, [])).toBe(99);
        // The production path: the eye is a fixed-size icon (12px), budgeted by
        // its pixel edge — 16 + 46.2 + (4 + 12) + 6 + 13.2 = 97.4 → 98.
        expect(nexusNodeRequiredWidth({ name: 'Sampler', idBadge: '#2', controlPx: 12 }, [])).toBe(98);
    });
});
