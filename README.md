# @loadscript/workspace

Workspace flow-canvas UI for the loadscript toolchain: the React graph editor
(`NexusDashboard`) and its node card (`NexusFlowNode`), rendering a nexus tree
on top of the **`@presource/workspace`** engine.

The package is the UI half of the deprecated `@presource/nexus`, split in two:

- `@presource/workspace` — the pure TypeScript engine: the node/tree model,
  the value semantics, the graph surgery (connect / disconnect / retype /
  clipboard) and the neutral flow shapes (`NexusFlowNodeShape` /
  `NexusFlowEdgeShape`) the adapter emits. It has no React and no reactflow
  dependency.
- `@loadscript/workspace` (this package) — React + reactflow rendering, the
  canvas state, the two React contexts (`NexusCanvasBridgeContext`,
  `NexusConnectionDragContext`) and the card geometry.

The dependency direction is one-way: this package depends on the engine, never
the other way round. Import the data model from `@presource/workspace` and the
renderer from here — this package's barrel does not re-export engine names.

## Install

```bash
yarn add @loadscript/workspace @presource/workspace
```

The package publishes TypeScript source (the same policy as the rest of the
workspace): `main`, `module`, `types` and `exports` all name `src/index.ts`, so
consumers resolve the sources directly and there is no build step to run. It
deliberately does **not** declare `"sideEffects": false` — importing the
dashboard pulls in `reactflow/dist/style.css`, and that flag would let a
bundler drop the stylesheet.

## Use

```tsx
import { nexusTree } from '@presource/workspace';
import { NexusDashboard } from '@loadscript/workspace';

const tree = nexusTree([{ id: 1, name: 'Source', values: { out: 'hello' } }]);

<NexusDashboard tree={tree} />;
```

React Flow's stylesheet arrives with the component; the host only has to give
the dashboard a sized parent.

## Development

```bash
yarn dev       # vite dev server on :4600 → index.html + src/main.tsx
yarn test      # vitest run --coverage (happy-dom + @testing-library/react)
yarn typecheck # tsc --noEmit
```

Run from this directory, or from the noobscript workspace root through the
`packages/loadscript/*` workspace glob. CI (`.github/workflows/ci.yml`) runs the
same typecheck and test commands on a clean `npm install`. There is no
`build`/`preview` script: a library ships source, so the only Vite entry that
needs a bundle is the dev server (see `vite.config.ts`).

## License

ISC
