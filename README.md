# Snowfall-JS

Lightweight, zero-dependency HTML5 Canvas snowfall engine where snow settles on headings, cards, buttons, and SVGs, and reacts to your mouse.

➡️ Try the live demo [here](https://sammed05.github.io/snowfall-js-web-effect/index.html).

## Features

- **Multi-layer depth & bokeh:** Four parallax flake layers (`bokeh`, `far`, `mid`, `near`) rendered with pre-cached radial gradient sprites.
- **Surface-aware accumulation:** Snow settles onto UI elements (`box` with rounded-corner support), typography (`text` glyph outlines), and inline vector graphics (`svg`).
- **2D fluid wind field:** Pointer movement injects velocity into a `32×18` advected fluid grid that stirs falling snow and sleeps automatically when idle.
- **Interactive brushing:** Moving the cursor across accumulated snow pushes drifts sideways and lofts particles into airborne spray.
- **Zero dependencies:** Single drop-in script with automatic or manual initialization.

![screenshot](screenshot.png)

## Quick Start

### 1. Include the script

**Via jsDelivr CDN:**

```html
<!-- Via jsDelivr CDN -->
<script src="https://cdn.jsdelivr.net/gh/SamMed05/snowfall-js@main/snowfall-js.js"></script>

<!-- Or via local file -->
<script src="./snowfall-js.js"></script>
```

That's it. Snowfall-JS automatically attaches to `document.body` and exposes the instance at `window.snow`.

### 2. Customize (optional)

Pass options via `data-*` attributes on the script tag:

```html
<script
  src="./snowfall-js.js"
  data-density="12"
  data-speed="1.1"
  data-wind="20"
  data-max-depth="8"
></script>
```

Or opt out with `data-no-auto-init` and initialize manually on any container with full options:

```html
<script src="./snowfall-js.js" data-no-auto-init></script>
<script>
  const snow = SnowfallJS.init(document.body, {
    density: 10,
    speed: 1.0,
    wind: 18,
    maxDepth: 7,
  });
</script>
```

### 3. Tag surfaces for snow accumulation

Add `data-snow-surface` to elements you want snow to settle on, and `data-snow-off` to containers you want excluded:

```html
<h1 data-snow-surface="text">Winter Title</h1>
<button data-snow-surface="box">Click Me</button>
<div data-snow-surface="svg"><svg>...</svg></div>
<aside data-snow-off>UI Controls (excluded)</aside>
```

| Attribute | Behavior |
| --- | --- |
| `data-snow-surface="box"` | Profiles the top edge of an element, following `border-radius` corners. |
| `data-snow-surface="text"` | Renders text offscreen using computed font metrics to settle snow on individual letters. |
| `data-snow-surface="svg"` | Rasterizes an inline `<svg>` in memory to detect exact top-edge slopes. |
| `data-snow-off` | Excludes the element and its children from snow surface detection. |

<details><summary>Configuration Options</summary>

| Option | Default | Description |
| --- | --- | --- |
| `density` | `10` | Flake density scaled by viewport area |
| `maxFlakes` | `1800` | Maximum number of base falling flakes |
| `speed` | `1` | Base fall speed multiplier |
| `wind` | `18` | Ambient horizontal wind velocity |
| `size` | `0.9` | Flake radius multiplier |
| `bokeh` | `true` | Enables soft out-of-focus foreground/background bokeh layer |
| `accumulate` | `true` | Enables snow buildup on tagged surfaces |
| `accumRate` | `1.2` | Rate at which landed flakes add depth |
| `maxDepth` | `7` | Target maximum snow cap height in pixels |
| `stick` | `0.65` | Probability (`0-1`) that a colliding flake sticks to a surface |
| `interactive` | `true` | Enables pointer wind impulses and snow brushing |
| `dprCap` | `2` | Maximum `devicePixelRatio` for canvas rendering |
| `zIndex` | `40` | CSS `z-index` for the overlay canvases |
| `surfaces` | `'[data-snow-surface]'` | CSS selector for snow-catching elements |
| `exclude` | `'[data-snow-off]'` | CSS selector for excluded containers |
| `flakeRgb` | `'238,244,255'` | RGB triplet used for flakes and snow caps |
| `textMinSize` | `20` | Minimum computed `font-size` (px) required for `text` surfaces |

</details>

## Runtime API

`SnowfallJS.init(container, options)` returns an instance with the following properties and methods:

- `snow.stats` - Live performance and particle counters (`{ fps, frameMs, flakes, landed }`).
- `snow.setOptions(partial)` - Merges new options, rebuilds flake sprites, and updates surface depth caps if `maxDepth` changed.
- `snow.fill(fraction = 0.85)` - Instantly seeds snow across all detected surfaces.
- `snow.clear()` - Clears all accumulated snow from surfaces.
- `snow.rebuild()` - Re-scans the DOM for surfaces (useful after dynamic layout or content changes).
- `snow.fastForward(seconds = 10)` - Advances the simulation offline to pre-build snowdrifts.
- `snow.getFluidGrid()` - Returns `{ cols, rows, active, u, v }` exposing the live 2D fluid velocity buffers.
- `snow.destroy()` - Stops the animation loop, removes event listeners, and detaches the canvases.

---

## How It Works

1. Two `position: fixed; pointer-events: none` overlay canvases are sized to match the viewport, separating falling/spray particles from accumulated snow.
2. Each depth layer pre-renders a radial-gradient sprite once on init and resize instead of creating gradients per flake every frame.
3. Pointer movement injects velocity impulses into a `32×18` fluid grid with semi-Lagrangian advection and exponential damping, automatically sleeping when idle.
4. Tagged elements are sampled into 1D pixel-column height-maps with neighbor relaxation so snow forms smooth, organic drifts and slides naturally when brushed.