/**
 * Card geometry — the PRESENTATION metrics of `NexusFlowNode`.
 *
 * These are pure numbers derived from the card's own CSS (header/row/footer
 * heights, border thickness, body padding, monospace glyph advance widths).
 * They live in the UI package — NOT in the `@presource/workspace` engine —
 * because they describe how a card is PAINTED, not what the graph means: the
 * engine exports neutral flow shapes (`NexusFlowNodeShape`/`NexusFlowEdgeShape`)
 * precisely so it stays renderer- and DOM-free.
 *
 * Two consumers import every number from THIS file (`flow-node-geometry.ts`) —
 * extracting them is the whole point, so neither the card nor its suite keeps a
 * private copy of the math:
 * - the card (`./nexus-flow-node.tsx`) — its styled pieces (Header/Row/Footer/
 *   Body heights) and `<NodeResizer>`'s `minWidth`/`minHeight` clamps;
 * - the card's suite (`./nexus-flow-node.test.tsx`) — it asserts the exact
 *   budget arithmetic, so the numbers must be importable without mounting React.
 *
 * What the engine keeps instead (`@presource/workspace`, `src/nexus/flow.ts`):
 * persisted layout data (`meta.pos`/`meta.size`) and the renderer contract,
 * including the wrapper's default/floor widths (`NEXUS_FLOW_NODE_DEFAULT_WIDTH`
 * / `NEXUS_FLOW_NODE_MIN_WIDTH`). Nothing here is persisted — it is all derived
 * from the card's CSS.
 *
 * Heights only — no handle offsets are derived from these: the default
 * reactflow CSS centers each handle inside its relative Row automatically
 * (see `NexusFlowNode`'s HANDLE VISIBILITY / handle-position notes).
 */

export const NEXUS_NODE_HEADER_HEIGHT = 26;
export const NEXUS_NODE_ROW_HEIGHT = 22;
export const NEXUS_NODE_FOOTER_HEIGHT = 18;

/**
 * Vertical space consumed by the Shell's own border: 1px top + 1px bottom.
 * The Shell is `box-sizing: border-box` filling the reactflow wrapper at
 * 100% height, so these 2px are subtracted FROM the space available to
 * header/rows/footer — the content-height budget must charge for them or
 * the resizer clamp ends 2px inside the final row.
 */
export const NEXUS_NODE_BORDER_HEIGHT = 2;

/**
 * Breathing space BETWEEN the final value row and the footer bar (Body's
 * padding-bottom). Charged into the content-height budget so the resizer
 * clamp lands at the padding's outer edge — not flush against the last
 * row's text.
 */
export const NEXUS_NODE_BODY_PADDING_BOTTOM = 4;

/**
 * The card's FULL content height for a given effective value row count:
 * title bar + one fixed-height row per value + footer bar + Shell border
 * + under-row breathing padding. Passed to `<NodeResizer>` as `minHeight`,
 * so a card can never be resized into a state where a value row (or its
 * padding) is clipped — the bound tracks the row count, which differs per
 * node (and grows with inheritance).
 */
export const nexusNodeContentHeight = (valueCount: number): number =>
    NEXUS_NODE_HEADER_HEIGHT +
    valueCount * NEXUS_NODE_ROW_HEIGHT +
    NEXUS_NODE_FOOTER_HEIGHT +
    NEXUS_NODE_BORDER_HEIGHT +
    NEXUS_NODE_BODY_PADDING_BOTTOM;

/**
 * Absolute frame floor — header + footer and nothing more (44). This is the
 * content height of a ZERO-row card, i.e. the point where the frame IS the
 * content; cards with rows are held higher by `nexusNodeContentHeight`.
 */
export const NEXUS_NODE_MIN_HEIGHT = NEXUS_NODE_HEADER_HEIGHT + NEXUS_NODE_FOOTER_HEIGHT;

// ── Node WIDTH restriction (min-width from required content) ────────────────
//
// The card may NEVER be resized narrower than the space its title and value
// rows genuinely need. Everything renders in `monospace`, whose advance width
// is a stable fraction of the font size (~0.6em for every common monospace
// face) — so text cost is measurable in characters, no DOM measuring needed.
// This is a deliberate PoC heuristic: slightly conservative beats pixel-perfect.

/** Advance width of one 11px monospace glyph (rows, title, id badge). */
export const NEXUS_NODE_CHAR_WIDTH = 6.6;
/** Advance width of one 9px monospace glyph (type badges, `extends`/`from` attributions). */
export const NEXUS_NODE_BADGE_CHAR_WIDTH = 5.4;

/** One row's cost for `nexusNodeRequiredWidth` — texts exactly as displayed. */
export type NexusNodeWidthRow = {
    /** The value key (left cluster label). */
    key: string;
    /** The type badge text ('string' | 'number' | ... | 'any' | '[]' — undeclared reads 'any'). */
    badge: string;
    /** The value preview text (FULL, untruncated — the space it should get). */
    preview: string;
    /** Inherited attribution text ('from #id') — absent on own rows. */
    attribution?: string;
};

/**
 * The minimum width the card's content honestly requires, in px:
 * `max(` header cost, widest row cost `)`.
 *
 * Header: Shell-side paddings (8+8) + title (11px) + an optional left
 * CLUSTER control (the bypass eye — 4px cluster gap + its advance: `control`
 * measures TEXT at 11px per code unit; `controlPx` budgets a fixed-size icon
 * — the eye is an EyeIcon now, so the node card passes its pixel edge) + a
 * 6px inter-cluster gap + `#id` badge (11px) + each extra badge
 * (9px, 6px gaps inside the right cluster).
 *
 * Row: paddings (14+14) + key (11px) + 6px cluster gap + type badge (9px
 * text + 4+4 horizontal padding) + 6px value gap + FULL preview text (11px
 * + 2+2 editor padding) + attribution (6px gap + 9px text) when inherited.
 */
export const nexusNodeRequiredWidth = (
    header: { name: string; idBadge: string; control?: string; controlPx?: number; extras?: Array<string> },
    rows: Array<NexusNodeWidthRow>,
): number => {
    const extras = header.extras ?? [];
    // The left cluster's control advance: a fixed-size icon (`controlPx`, the
    // eye's real edge) wins over the text-measuring `control` path.
    const controlAdvance = header.controlPx ?? (header.control ? header.control.length * NEXUS_NODE_CHAR_WIDTH : 0);
    const headerWidth =
        16 + // Header horizontal paddings (8 + 8)
        header.name.length * NEXUS_NODE_CHAR_WIDTH +
        (header.controlPx !== undefined || header.control ? 4 + controlAdvance : 0) + // HeaderLeft cluster: gap + bypass eye
        6 + // gap between the left cluster and the right cluster
        header.idBadge.length * NEXUS_NODE_CHAR_WIDTH +
        extras.reduce((total, text) => total + text.length * NEXUS_NODE_BADGE_CHAR_WIDTH, 0) +
        extras.length * 6; // HeaderRight's own 6px gaps
    let rowMax = 0;
    for (const row of rows) {
        const rowWidth =
            28 + // Row horizontal paddings (14 + 14)
            row.key.length * NEXUS_NODE_CHAR_WIDTH +
            6 + // KeyCluster gap between key and badge
            row.badge.length * NEXUS_NODE_BADGE_CHAR_WIDTH +
            8 + // TypeBadge horizontal paddings (4 + 4)
            6 + // gap between the label cluster and the value cell
            row.preview.length * NEXUS_NODE_CHAR_WIDTH +
            4 + // EditableBox horizontal paddings (2 + 2)
            (row.attribution ? 6 + row.attribution.length * NEXUS_NODE_BADGE_CHAR_WIDTH : 0);
        if (rowWidth > rowMax) rowMax = rowWidth;
    }
    return Math.ceil(Math.max(headerWidth, rowMax));
};
