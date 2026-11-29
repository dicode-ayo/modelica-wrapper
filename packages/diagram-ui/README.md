# @dicode/diagram-ui

[Lit](https://lit.dev/) + [Babylon.js](https://www.babylonjs.com/) custom elements
(`<om-*>`) that render an interactive Modelica **graphical layout editor** in the
browser. Feed it a `DiagramLayout` from
[`@dicode/omc-client`](https://www.npmjs.com/package/@dicode/omc-client);
it draws the diagram in a WebGL scene, handles picking/selection/drag, and emits
DOM `CustomEvent`s for every gesture (move, connect, double-click, parameter
edit). It also ships the schema-driven parameter side-panel and the library
browser.

It is **host-agnostic** — it knows nothing about VSCode, OMC, or any transport. It
takes a layout in (as a property) and emits events out. That keeps it testable in
Storybook and embeddable anywhere.

> Part of the [modelica-wrapper](https://github.com/dicode-ayo/modelica-wrapper)
> monorepo, where it runs inside the extension's webview. See
> [diagram rendering](https://github.com/dicode-ayo/modelica-wrapper/blob/main/docs/diagram-rendering.md)
> and the [communication protocol](https://github.com/dicode-ayo/modelica-wrapper/blob/main/docs/protocol.md).

## Requirements

- A **browser environment** with WebGL (Babylon.js renders the scene).
- A **bundler** (Vite, esbuild, webpack, …). The package ships ESM + CSS
  side-effect imports and pulls in `@babylonjs/*`, `lit`, and `@awesome.me/webawesome`.

## Install

```sh
npm add @dicode/diagram-ui @dicode/omc-client
```

## Quick start

```ts
// 1. Register the WebAwesome theme bridge once at app startup:
import "@dicode/ui-common/webawesome-setup";

// 2. Import the elements you use — importing registers the custom elements
//    (their @customElement decorators run on module load):
import { OmGraphicalLayout } from "@dicode/diagram-ui";

// 3. Use the element and hand it a DiagramLayout:
const el = document.createElement("om-graphical-layout");
el.layout = layout;            // DiagramLayout from omc-client's producer
document.body.append(el);

el.addEventListener("om-graphical-layout-change", (e) => {
  // e.detail is the new layout after a move/resize/delete — persist it
});
el.addEventListener("om-connection-create", (e) => {
  const { fromKey, toKey, waypoints } = e.detail;
});
el.addEventListener("om-double-click", (e) => {
  // e.detail.key — open a parameter panel for the component, etc.
});
```

In a Lit/HTML template the same element is just:

```html
<om-graphical-layout .layout=${layout}></om-graphical-layout>
```

## Element catalog

| Element | Role |
| --- | --- |
| `<om-scene>` | Root: Babylon engine + camera (orthographic 2D / perspective 3D), pan/zoom, on-demand rendering. |
| `<om-graphical-layout>` | Orchestrator: renders a `DiagramLayout`, wires interaction, selection, and the parameter panel. |
| `<om-component>` / `<om-connector>` | A sub-component (textured icon plane) / a connector port. |
| `<om-connection>` / `<om-edge>` | Connection wires (orthogonally routed). |
| `<om-label>` | Text labels (names, value readouts). |
| `<om-rectangle>` `<om-polygon>` `<om-line>` `<om-ellipse>` `<om-text>` `<om-bitmap>` | The six shape primitives. |
| `<om-icon-provider>` | SVG → Babylon texture cache for component icons. |
| `<om-grid-axis>` | Grid + coordinate-system extent. |
| `<om-parameter-panel>` / `<om-parameter-form>` | Model-driven floating parameter card. |
| `<om-library-tree>` | Virtualized class tree; drag source for place-on-canvas. |
| `<om-action-panel>` | Toolbar (check / simulate / parameters / rotate / flip / draw). |
| `<om-shape-prompt>` | Modal a freshly-drawn Text / Bitmap waits on for its string / image. |
| `<om-overlay-stack>` | Corner rail that stacks and clamps the floating overlays. |
| `<om-multibody-root>` | MultiBody 3D preview root (experimental). |

## Events

`<om-graphical-layout>` emits these bubbling, composed `CustomEvent`s
(typed as `LayoutEvents`):

| Event | `detail` |
| --- | --- |
| `om-graphical-layout-change` | the new `DiagramLayout` |
| `om-connection-create` | `{ fromKey, toKey, waypoints }` |
| `om-selection-change` | `{ keys }` |
| `om-double-click` | `{ key }` |
| `om-context-menu` | context-menu target |
| `om-add-component-request` | `{ className, position }` |
| `om-open-diagram-request` | `{ className }` |
| `om-resize` | resize details |

The parameter form (`<om-parameter-panel>` / `<om-parameter-form>`) emits
`om-panel-change`, `om-panel-submit`, `om-panel-cancel`, and `om-panel-reset`.

## Keyboard shortcuts

`<om-graphical-layout>` binds a small default keymap (`DEFAULT_KEYMAP` in
`src/commands/diagram-commands.ts`) for its edit commands — rotate, flip,
delete, and so on. Press **?** (Shift+/) to open the keyboard-shortcuts help
dialog, generated from the same `CommandRegistry` and keymap the context menu
and action panel read, so the reference can never drift from what's actually
bound. A host that sets `host-managed-keys` (e.g. the VSCode extension, which
binds shortcuts as native keybindings and dispatches them via
`runCommandById`) still gets an accurate help dialog, since it reads the same
registry and keymap regardless of who triggers the dispatch.

## Drawing tools

`setActiveTool(tool)` arms a drawing tool (`select` disarms); the action
panel's draw split button does the same and mirrors `om-tool-change`. Drawn
shapes land in the host class's own layer only, never an inherited one, and
the tool disarms after one shape.

- **Rectangle / Ellipse / Text / Bitmap** draw by press-drag-release. The drag
  previews as the real primitive and the release snaps it to the grid.
- **Line / Polygon** draw one vertex per click, finished by a double-click or
  Enter.

A Text or Bitmap doesn't commit on release: `<om-shape-prompt>` asks for the
Text's string, or for an image file whose contents the Bitmap inlines as
base64 `imageSource`. Cancelling the prompt drops the draft and leaves the
layout untouched. While the prompt is up it emits
`om-panel-focus-change`, the same focus report `<om-parameter-panel>` emits, so
a `host-managed-keys` embedder can keep its single-letter shortcuts from firing
while the user types.

## Parameter panel

`<om-parameter-panel>` is a model-driven floating card: set its `model`
(`ParameterModel`), `heading`, `open`, and (optionally) `show-reset`, and it
renders one row per field — text/number/boolean/enum/array widgets, optional unit
dropdowns with affine conversion, `Dialog` tab/group layout, and `Dialog.enable`
gating. A group's header shows the first `Dialog(groupImage)` among its fields,
as an `<img>` whose `src` must already be loadable (the extension host inlines
`modelica://` URIs as `data:` URIs). On submit it back-converts display units to
base units and drops disabled fields.

It does not position itself — the host is a plain flow box, so the embedder
places and clamps it. `<om-overlay-stack>` is that container: a corner rail
that stacks the card under `<om-action-panel>` and bounds its height, after
which the card scrolls its own body.

It is non-modal: no backdrop, and the surface behind it stays interactive.
Escape, the header's ✕, and the form's Cancel all emit `om-panel-cancel`; the
embedder owns `open` and clears it. The full flow is documented
[here](https://github.com/dicode-ayo/modelica-wrapper/blob/main/docs/parameter-panel.md).

## Styling

The look is driven by `--om-*` CSS custom properties defined in
[`om-tokens.ts`](../ui-common/src/om-tokens.ts) (spacing, radii, z-layers, form
control sizing, modal/panel dimensions, typography, state opacities). They
inherit through the shadow DOM, so override any of them on a light-DOM ancestor:

```css
body { --om-space-md: 10px; --om-panel-float-width: 480px; }
```

## What it does *not* do

- It makes **no OMC calls** and holds **no model state** — the embedder owns the
  `DiagramLayout` and decides what to do with emitted events.
- It has **no undo** — layout-op helpers (`applyDeltaMove`, `applyRotate`,
  `applyDelete`, …) return *new* layouts; the embedder commits/records them.

## License

See the [repository](https://github.com/dicode-ayo/modelica-wrapper).
