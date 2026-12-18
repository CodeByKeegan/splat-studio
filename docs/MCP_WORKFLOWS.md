# Splat Studio MCP workflows — tutorials

Step-by-step recipes for driving Splat Studio through its MCP server — from everyday
conversions to the workflows you'd never guess existed. Each tutorial lists the exact
tool calls, what comes back, and the pitfalls.

**Before you start:** Splat Studio must be running and your MCP client connected — see
[MCP_SETUP.md](MCP_SETUP.md). Tutorials marked **(editor)** additionally need
**Settings → Agent control (MCP)** ticked in the app.

---

## The three things to know first

**1. Long operations are jobs.** `convert`, `build_lod`, `render_image`,
`generate_collision`, `trim_region`, and `get_summary` return `{ jobId }` immediately.
Always follow with:

```
jobs(action: "wait", id: <jobId>, timeout_ms: 300000)   → blocks until done/error
jobs(action: "get",  id: <jobId>)                        → full record: log, outputs, viewables
```

On `timeout` the job **keeps running server-side** — wait again or `cancel` it.

**2. Coordinate frames.** The live viewport (`camera`, `viewport_click`,
`measure`) speaks **viewer-world**. Almost everything the CLI consumes — `convert`
translate/rotate/filters, `trim_region`, `set_region` (all targets), and
`generate_collision`'s crop region — speaks the **splat frame**: viewer
`[x, y, z]` → `[x, -y, -z]` (a 180° flip about X). The cameras in
`render_image` and `render_pose` use the **CLI render world**, while
`generate_collision(seedPos)` and `set_collision_gizmo(seed)` use **voxel space**.
Both map viewer `[x, y, z]` → `[-x, y, -z]`
(180° about Y). Editor tools that hand you CLI-ready numbers (`measure` → `scale`,
`set_origin` → `translate`, `render_pose`) already do the conversion — prefer them
over converting by hand.

**3. Errors are uniform.** Every failure is `{ error, message }` with `error` one of
`no-editor`, `control-disabled`, `bad-input`, `job-failed`, `not-found`, `timeout`,
`gpu-required`. Before any editor work, probe headlessly:

```
inspect(target: "editor_status")   → { connected, controlEnabled, ... }
```

---

## Common workflows

### 1. Import and inspect a splat

Bring a local file in, then find out what you're working with.

```
projects(action: "create", name: "My Scan")                       (skip if it exists)
import_file(project: "My Scan", source_path: "C:/scans/room.ply")
inspect(target: "stats", project: "My Scan", input: "room.ply")   → { count, extents }
get_summary(project: "My Scan", input: "room.ply")                → { jobId }
jobs(action: "wait", id: ...) then jobs(action: "get", id: ...)
```

The per-column stats table (mins/maxes/NaN counts per gaussian attribute) is in the
**job log**, not a file. Pitfalls: `import_file` **overwrites** an existing file with
the same name; project/file names allow only letters, digits, spaces, and `( ) . _ -`.

### 2. Convert to web-ready SOG

The bread-and-butter conversion — a compressed bundle any PlayCanvas app can stream.

```
convert(project: "My Scan", input: "room.ply", format: "sog")     → { jobId }
jobs(action: "wait", id: ...)                                     → outputs: room.sog
```

Options worth reaching for: `shColorError: 2` (higher colour fidelity; `10` = smaller
file, default 5; needs a GPU), `sogVersion: 2` for viewers on a PlayCanvas engine older
than 2.24.1, `device: "cpu"` if there's no GPU (SOG has a CPU fallback), `format:
"sog-unbundled"` for a folder of loose WebP files instead of one bundle.

### 3. Streamed LOD for big scenes

Over ~2M gaussians, a single SOG stalls the first paint. Bake a streamed multi-LOD
bundle instead — and let the server suggest the settings:

```
suggest_lod_settings(project: "City", input: "city.ply")
   → { suggestion: { mode, lodLevels, lodKeepPercent, lodChunkCount, lodChunkExtent }, rationale }
build_lod(project: "City", input: "city.ply", mode: "decimate", ...suggestion)
jobs(action: "wait", id: ..., timeout_ms: 1800000)                (big scenes take a while)
```

Output is a `lod-meta.json` bundle folder. Deleting that entry point via
`files(action: "delete")` removes the whole folder. The bake also writes a
`build-meta.json` recipe into the bundle — read it back later with
`inspect(target: "lod_recipe", project, input: <the lod-meta.json path>)` to see the
source per level, environment selection, effective settings, and per-level gaussian
counts (bundles baked before this feature return `not-found`).

Pass `decimateAlgorithm: "uniform"` to decimate every derived level at a flat rate (lower
memory); omitted or `"adaptive"` allocates removal by local error, which is better on
mixed-scale content such as skies. The effective choice lands in `build-meta.json`.
`"uniform"` is also the only algorithm that runs on CPU once a scene is large enough to
split into multiple blocks (roughly 2M+ gaussians) — adaptive with `device: "cpu"` there
fails as `gpu-required`.

Pass `filterNaN: true` when a source may contain non-finite gaussians. The LOD writer
aborts the whole bake on the first one (`has a non-finite position; run --filter-nan …`),
so this is the remedy — it applies to every level in both modes, and the choice lands in
`build-meta.json`.

### 4. Collision mesh for a game engine

Voxelize the splat into `*.collision.glb` (plus voxel debug files). **GPU required.**

```
generate_collision(project: "My Scan", input: "room.ply",
                   voxelSize: 0.05, seedPos: [0, 1, 0],
                   carve: { height: 1.8, radius: 0.4 })
```

- `seedPos` is voxel space (viewer `[x, y, z]` → `[-x, y, -z]`); `[0, 1, 0]` = 1 m above
  the floor at the origin — a good default for indoor scans. It seeds the flood fill
  that separates inside from outside.
- `carve` guarantees a player-capsule-sized tunnel stays open.
- **The preflight may refuse:** huge scene × fine voxel overflows the marching-cubes
  vertex limit. The refusal includes `{ preflight }` with the estimated load. Raise
  `voxelSize`, crop with `filterBox`/`filterSphere`, or (accepting the crash risk)
  pass `overridePreflight: true`.
- No GPU → `{ error: "gpu-required" }`.

### 5. Render a hero image

Offline WebP render with full camera control — no editor needed.

```
render_image(project: "My Scan", input: "room.ply", image: {
    camera: "3,1.6,-3", lookAt: "0,1,0", fov: 50,
    resolution: "1920x1080", background: "0.1,0.1,0.12"
})
```

Camera vectors are CLI render-world `"x,y,z"` strings (viewer `[x, y, z]` → `[-x, y, -z]`). For depth of field add
`fStop: 1.4, focusDistance: 4` (optionally `quality: "draft" | "high"`, or `samples: 64`
for a fixed count; each sample is a full render). To *see* what the camera will frame before burning a
render, use the editor: `render_pose(action: "set", camera: [...], lookAt: [...])`
shows a frustum in the viewport, then `viewport_screenshot(max_width: 800)` to check.

### 6. Clean up a noisy capture

Raw scans come with floaters, NaN gaussians, and background junk.

```
convert(project: "My Scan", input: "room.ply", format: "ply",
        filterNaN: true, filterFloaters: {})
```

- `filterFloaters: {}` uses the CLI defaults (size 0.05 / opacity 0.1 / min 0.004) —
  it's **GPU-only**; on `gpu-required` fall back to
  `filterValue: { column: "opacity", comparator: "gt", value: 0.05 }`.
- Check the damage: `inspect(target: "stats")` before and after — count should drop,
  extents should tighten.
- There's a canned prompt for this: `clean_up_scan`.

### 7. Crop to a region / carve out junk

`trim_region` rewrites the splat with gaussians removed (`mode: "remove"`) or kept
(`mode: "keep"`) inside a box and/or sphere — the thing `-B`/`-S` filters can't do in
one step. Works on any single-file splat; non-PLY inputs are decompressed first,
output is always `.ply`.

```
trim_region(project: "My Scan", input: "room.ply", mode: "keep",
            box: [-5, "", -5, 5, "", 5])          ("" = that side unbounded)
```

Box/sphere are the splat frame (viewer `[x, y, z]` → `[x, -y, -z]`). To set the region visually first **(editor)**:
`set_region(target: "crop_box", box: [...])`, confirm with `viewport_screenshot`,
then run the trim headlessly with the same numbers.

---

## Uncommon workflows

### 8. 360° panorama render

Equirectangular render for VR viewers / skyboxes — one line of difference:

```
render_image(project: "My Scan", input: "room.ply", image: {
    projection: "equirect", camera: "0,1.6,0", resolution: "4096x2048"
})
```

`equirect` **rejects** `fov` and the depth-of-field options — omit them entirely (the
CLI errors rather than ignoring them). The resolution **must be 2:1** (`width = 2 ×
height`; omit it for the 2048x1024 default). `camera` is the pano's eye point. The
output WebP drops straight into Splat Studio's own skybox slot:
`set_view_option(option: "skybox", value: "<file>")`.

For a plan or elevation, use `projection: "ortho"` instead. It frames by `orthoHeight`
(half the image height in world units; omit it to auto-fit the look-at point) and also
rejects `fov` and depth of field:

```
render_image(project: "My Scan", input: "room.ply", image: {
    projection: "ortho", camera: "0,10,0", lookAt: "0,0,0", up: "0,0,1", orthoHeight: 5
})
```

### 9. Motion-blur render

Supply an end pose and the renderer integrates the camera path:

```
render_image(project: "My Scan", input: "room.ply", image: {
    camera: "3,1.6,-3",  lookAt: "0,1,0",
    cameraEnd: "2.6,1.6,-3.4", lookAtEnd: "0,1,0",
    shutter: 0.5, quality: "high", resolution: "1920x1080"
})
```

`shutter` (0–1, default 1) is the exposure fraction of the move (0.5 = 180° film look); `quality` (`draft` / `normal` /
`high`) renders samples until the noise is low enough, capped by `maxSamples` (default 512);
`samples: 64` renders exactly that many. Keep the move small — motion blur sells at 10–20 cm of travel.

### 10. Scale to real-world units *(editor)*

Photogrammetry splats are rarely metric. Measure a known span, then apply the scale:

```
inspect(target: "editor_status")                       → needs connected + controlEnabled
load_into_viewport(action: "load", project: "My Scan", file: "room.ply")
panel(action: "open", id: "panel-edit")
measure(action: "measure", points: [[a...], [b...]])   (this also turns measure mode on)
measure(action: "set_length", length: 0.82)            (the span's real size in meters)
measure(action: "measure")                             → { a, b, distance, scale }
convert(project: "My Scan", input: "room.ply", format: "ply", scale: <scale>)
```

The `scale` field is precomputed: real length ÷ measured span. `viewport_click` can
fine-tune a marker, but only once measure mode is on (the `points` call above enables
it). Canned prompt: `scale_to_real_world`.

### 11. Recenter the origin *(editor)*

Put the origin where the content actually is (engines expect it):

```
set_origin(point: [1.2, 0.0, -3.4])                    (viewer-world; or place via viewport_click)
   → { placed: true, translate: [x, y, z] }            (already in the splat frame convert expects)
convert(project: "My Scan", input: "room.ply", format: "ply", translate: <translate>)
```

### 12. Environment-shell LOD (combine mode)

For scenes with a hero object inside a big backdrop: keep the backdrop always visible
as a cheap shell while the subject streams in detail.

```
build_lod(project: "Museum", input: "statue-full.ply", mode: "combine",
          lodFiles: ["statue-half.ply", "hall-backdrop.ply"],
          lodEnvFlags: [false, true])
```

`input` is LOD 0 (finest). `lodFiles` are progressively lighter levels;
`lodEnvFlags[i]: true` marks that file as the always-visible environment (LOD −1).
At least one non-env level is required. Make the lighter levels first with
`convert(..., decimate: "50%")`.

### 13. Procedural splats from a generator

A `.mjs` generator is a script that synthesizes gaussians — useful for test patterns,
plinths, particle beds. Drop one in the project (see `examples/gen-grid.mjs`), then:

```
inspect(target: "generator_params", project: "Lab", input: "gen-grid.mjs")
   → its advertised params (the GUI shows these as sliders)
convert(project: "Lab", input: "gen-grid.mjs", format: "ply",
        params: "count=50000,size=2")
```

### 14. Data exports: CSV and a self-contained HTML viewer

```
convert(project: "My Scan", input: "room.ply", format: "csv")    → spreadsheet-ready gaussian table
convert(project: "My Scan", input: "room.ply", format: "html")   → single shareable HTML viewer
```

CSV gets you per-gaussian data for external analysis (opacity histograms, density
plots). The HTML export embeds everything — send it to someone with no tooling at all.
`format: "spz"` (Niantic) and `format: "glb"` (KHR_gaussian_splatting) cover engine
interchange; `spzVersion: 3` if the consumer is on the older spec.

### 15. Visual QA loop *(editor)*

Verify outputs by looking at them — the way a human would:

```
load_into_viewport(action: "load", project: "My Scan", file: "collision.collision.glb")
set_view_option(option: "collision_style", value: "xray")
camera(action: "frame")
viewport_screenshot(max_width: 1024)          → image comes back inline
history(action: "undo")                        (roll back a form/view misstep)
```

Screenshots default to full viewport resolution (≤1920); pass `max_width` for cheaper
quick looks. `history` undoes form fields, loaded-splat, and layer-visibility changes —
**not** job outputs or file deletes.

### 16. Batch pipeline across a whole workspace

Chain everything headlessly — e.g. "make every raw scan web-ready":

```
workspace(action: "get")                              → { path, projects }
for each project:
    files(action: "list", project: P)                 → pick kind "splat" inputs (most carry gaussians; absent when no cheap read exists, e.g. .ksplat/.lcc/.glb/.csv — fall back to inspect stats)
    inspect(target: "stats", project: P, input: F)
    if count > 2M:  suggest_lod_settings → build_lod(mode: "decimate", ...)
    else:           convert(format: "sog")
    jobs(action: "wait", id: ...)                     → run jobs sequentially
```

Notes: jobs run concurrently as subprocesses, but GPU-heavy jobs contend — wait for
each before starting the next. `workspace(action: "set", path: ...)` re-points the
whole app live (create with `create: true`) — but **switching workspaces resets the
editor-control consent to OFF**, so a mixed headless+editor batch needs the user to
re-tick the toggle after each switch.

---

## Troubleshooting quick table

| Symptom | Meaning | Fix |
|---|---|---|
| `timeout` from headless tools | App not running / wrong port | Start Splat Studio; the server re-finds the port automatically on the next call |
| `no-editor` | App up, no GUI bridge | Open the app window; give it a second |
| `control-disabled` | Consent off | Settings → Agent control (MCP) — remember it resets on workspace switch |
| `gpu-required` | Collision / floater removal / `filterCluster` without GPU | Use a GPU machine, or the documented CPU fallbacks |
| `{ refused: true, preflight }` | Collision vertex-limit guard | Raise `voxelSize`, crop the region, or `overridePreflight: true` |
| `job-failed` | CLI run died | `jobs(action: "get")` — the tail of the log has the real error |

For the agent-facing playbook version of these recipes, see
`.claude/skills/splat-studio-workflows/`. Setup and troubleshooting:
[MCP_SETUP.md](MCP_SETUP.md).
