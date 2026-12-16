/**
 * Dev entry (`yarn dev` → Vite dev server only).
 *
 * Nothing imports this file: the library publishes TS source through
 * `src/index.ts`, and `src/main.tsx` sits outside that graph (it is also
 * excluded from coverage — a dev mount is not testable behavior). `index.html`
 * is the only referent, mirroring the `@loadscript/chat` convention where the
 * dev mount is `src/main.tsx`.
 *
 * Renders `NexusDashboard` with a seeded demo tree (the same graph as the
 * `TreeVisualisation` story: a diffusion-style chain with three inbound links
 * to KSampler). Positions come from `meta.pos`; edit values here and watch the
 * canvas update through fast refresh.
 *
 * The split is visible in the two imports: the UI comes from THIS package's
 * barrel (the exact public surface consumers get), while `nexusTree` — the
 * data model — comes from the engine, `@presource/workspace`.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import { nexusTree } from '@presource/workspace';
import { NexusDashboard } from './index';

// Demo graph: links are VALUE-TO-VALUE (`[sourceId, sourceValueKey]` — only
// values connect; the node itself has no connectors), positions in `meta.pos`,
// SIZES in `meta.size` ([width, height] — same tuple the resizer writes back
// through `nexusFlowPersistSize`; sized nodes survive json() round trips).
const tree = nexusTree([
    {
        id: 1,
        name: 'CheckpointLoaderSimple',
        values: { ckpt_name: { value: 'sdxl_base.safetensors', type: 'string' } },
        // SMALL node (narrower/shorter than the 208px-default card).
        meta: { pos: [0, 40], size: [164, 88] },
    },
    {
        id: 2,
        name: 'CLIPTextEncode',
        values: { clip: ['1', 'ckpt_name'], text: { value: 'a fox robot, cinematic', type: 'string' } },
        meta: { pos: [0, 260] },
    },
    {
        id: 4,
        name: 'CLIPTextEncode (negative)',
        values: { clip: ['1', 'ckpt_name'], text: { value: 'blurry, low quality', type: 'string' } },
        meta: { pos: [0, 440] },
    },
    {
        id: 3,
        name: 'KSampler',
        values: {
            model: ['1', 'ckpt_name'],
            positive: ['2', 'text'],
            negative: ['4', 'text'],
            seed: 42,
            steps: 20,
            cfg: 8.0,
            sampler_name: { value: 'euler', options: ['euler', 'euler_ancestral', 'lms'] },
        },
        // LARGE node (seven rows — widened + heightened).
        meta: { pos: [340, 120], size: [320, 250] },
    },
    {
        id: 5,
        name: 'VAEDecode',
        values: { samples: ['3', 'seed'], vae: ['1', 'ckpt_name'] },
        // WIDE-SHORT node.
        meta: { pos: [680, 40], size: [260, 96] },
    },
    {
        id: 6,
        name: 'SaveImage',
        values: { images: ['5', 'samples'], filename_prefix: 'ComfyUI' },
        meta: { pos: [680, 220] },
    },
    // Inheritance demo: SamplerTurbo EXTENDS SamplerBase and overrides `steps`;
    // the inherited rows render dimmed (attributed "from #7") and stay
    // connectible like any other value row. Explicit 'number' types exercise
    // the typed↔typed wire-matching rule (string rows are not offered as
    // possible connections for these).
    {
        id: 7,
        name: 'SamplerBase',
        values: { seed: { value: 1, type: 'number' }, steps: { value: 10, type: 'number' }, cfg: { value: 6.0, type: 'number' } },
        meta: { pos: [0, 640] },
    },
    {
        id: 8,
        type: '7',
        name: 'SamplerTurbo',
        values: { steps: 30 },
        meta: { pos: [340, 640] },
    },
]);

// React 18 root API (react-dom@18 in this workspace).
createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
        <NexusDashboard tree={tree} />
    </React.StrictMode>,
);
