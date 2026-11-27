/**
 * NexusDashboard story — Proof of Concept showcase.
 *
 * A diffusion-style graph seeded through `nexusTree`, rendered by the
 * dashboard. Node positions come from `meta.pos` (mirrors ComfyUI's
 * `WorkflowNode.pos`); node SIZES come from `meta.size` ([width, height] —
 * the same tuple `nexusFlowPersistSize` writes when a card is resized); edges
 * derive from the linked values, always value → value
 * (`[sourceId, sourceValueKey]`):
 *
 *   CheckpointLoaderSimple (1).ckpt_name ─▶ (2).clip · (3).model · (4).clip · (5).vae
 *   CLIPTextEncode (2).text ─▶ KSampler (3).positive
 *   CLIPTextEncode negative (4).text ─▶ KSampler (3).negative
 *   KSampler (3).seed ─▶ VAEDecode (5).samples ─▶ SaveImage (6).images
 */
import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { styledComponent } from '@presource/react';
import { nexusTree, type NexusNodeSpec, type NexusTreeInstance } from '@presource/workspace';
import { NexusDashboard } from './nexus-dashboard';

// Fixed-size canvas host so fitView has a meaningful viewport.
const Canvas = styledComponent('div', { width: 960, height: 540 });

const meta: Meta<typeof NexusDashboard> = {
    title: 'Nexus/Dashboard',
    component: NexusDashboard,
    decorators: [
        (Story) => (
            <Canvas>
                <Story />
            </Canvas>
        ),
    ],
};
export default meta;

// Graph uses explicit ids + meta.pos (+ meta.size on resized nodes) so the
// layout is deterministic. `meta.size = [width, height]` mirrors what
// `nexusFlowPersistSize` writes when a card is resized on the canvas — nodes
// WITHOUT it fall back to the 208px default width and content-sized height.
const tree = nexusTree([
    {
        id: 1,
        name: 'CheckpointLoaderSimple',
        // ckpt_name is EXPLICITLY typed 'string' — dragging a wire from it only
        // lists string-compatible targets (its linked consumers are untyped =
        // accept anything, per `nexusFlowTypesCompatible`).
        values: { ckpt_name: { value: 'sdxl_base.safetensors', type: 'string' } },
        // SMALL node: narrower and shorter than the default card.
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
        // LARGE node: the sampler carries the most rows, so it is resized wide
        // and tall — survives json() save/load through the meta.size tuple.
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
    // connectible like any other value row.
    {
        id: 7,
        name: 'SamplerBase',
        // Explicit 'number' types demo the typed↔typed matching rule: dragging
        // from KSampler's numeric rows (seed/steps/cfg) offers these as
        // possible connections; string rows are NOT offered.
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

export const TreeVisualisation: StoryObj<typeof NexusDashboard> = {
    args: { tree },
};

// Strips a tree back into raw specs (ids + names + values) with meta cleared —
// used to re-seed the same graph without positions for the grid-fallback demo.
const stripPositions = (source: NexusTreeInstance): NexusNodeSpec[] => {
    const specs: NexusNodeSpec[] = [];
    source.each(({ node }) => {
        // node.values (normalized entries) re-normalize idempotently via nexusNode.
        specs.push({ id: node.id, name: node.name, values: node.values });
    });
    return specs;
};

// Same graph without meta.pos — exercises the deterministic 3-column grid fallback.
export const GridFallback: StoryObj<typeof NexusDashboard> = {
    args: { tree: nexusTree(stripPositions(tree)) },
};
