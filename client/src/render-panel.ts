// Render panel: WebP camera/image options, the in-viewport render frustum
// preview, and the render run.
import * as api from './api';
import { $, renderInput } from './dom';
import { viewer } from './state';
import { showToast, panelValid } from './ui';
import { panelActive, refreshCameraViewHint } from './dockview';
import { rebuildSceneList } from './viewport';
import { runJob } from './jobs';

const renderRun = $<HTMLButtonElement>('render-run');

// per-axis triplet fields <-> the "x,y,z" strings the CLI/API contract uses
export const vecFieldIds = (base: string): string[] => [`${base}-x`, `${base}-y`, `${base}-z`];
const readVecField = (base: string): string => vecFieldIds(base).map((id) => String(Number($<HTMLInputElement>(id).value) || 0)).join(',');
export const writeVecField = (base: string, csv: string): void => {
    const parts = csv.split(',');
    vecFieldIds(base).forEach((id, i) => { $<HTMLInputElement>(id).value = String(Number(parts[i]) || 0); });
};

// WebP: grab the viewer camera, converted to CLI render space
$<HTMLButtonElement>('webp-from-viewer').onclick = () => {
    if (!viewer) return showToast('Viewer is still starting up', true);
    const pose = viewer.cameraRenderPose();
    writeVecField('webp-camera', pose.camera);
    writeVecField('webp-lookat', pose.lookAt);
    updateRenderFrustum();
    showToast('Camera set from viewer — adjust if needed');
};

// blank field by id -> undefined, else trimmed string / Number
const strOrUndef = (id: string): string | undefined => {
    const v = $<HTMLInputElement>(id).value.trim();
    return v === '' ? undefined : v;
};
const numOrUndef = (id: string): number | undefined => {
    const v = $<HTMLInputElement>(id).value.trim();
    return v === '' ? undefined : Number(v);
};

const projectionOf = () => $<HTMLSelectElement>('webp-projection').value as 'pinhole' | 'ortho' | 'equirect';

// matches the server's auto --ortho-height (autoOrthoHeight in server/commands.mjs)
const autoOrthoHeight = (): number => {
    const a = readVecField('webp-camera').split(',').map(Number), b = readVecField('webp-lookat').split(',').map(Number);
    const fov = Math.min(179, Math.max(1, numOrUndef('webp-fov') || 60));
    return Math.max(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * Math.tan(fov * Math.PI / 360), 0.001);
};

const webpImageOptions = (): api.ImageOptions => ({
    camera: readVecField('webp-camera'),
    lookAt: readVecField('webp-lookat'),
    fov: numOrUndef('webp-fov'),
    resolution: strOrUndef('webp-resolution'),
    background: strOrUndef('webp-background'),
    projection: projectionOf(),
    orthoHeight: projectionOf() === 'ortho' ? numOrUndef('webp-orthoheight') : undefined,
    fStop: numOrUndef('webp-fstop'),
    focusDistance: numOrUndef('webp-focus'),
    cameraEnd: strOrUndef('webp-cameraend'),
    shutter: numOrUndef('webp-shutter'),
    ...blurSampling()
});

// depth of field or motion blur is on (the sampling options only apply then)
const blurOn = (): boolean => (projectionOf() === 'pinhole' && !!strOrUndef('webp-fstop')) || !!strOrUndef('webp-cameraend');

const blurSampling = (): Pick<api.ImageOptions, 'quality' | 'samples' | 'maxSamples'> => {
    if (!blurOn()) return {};
    const q = $<HTMLSelectElement>('webp-quality').value;
    if (q === 'exact') return { samples: numOrUndef('webp-samples') };
    return { quality: q === '' ? undefined : q as 'draft' | 'high', maxSamples: numOrUndef('webp-maxsamples') };
};

// projection and blur choices decide which camera rows apply
export const updateRenderRows = (): void => {
    const projection = projectionOf();
    const pinhole = projection === 'pinhole';
    $('row-webp-fov').classList.toggle('hidden', !pinhole);
    $('row-webp-orthoheight').classList.toggle('hidden', projection !== 'ortho');
    $('webp-dof-rows').classList.toggle('hidden', !pinhole);
    $('row-webp-blurquality').classList.toggle('hidden', !blurOn());
    const exact = $<HTMLSelectElement>('webp-quality').value === 'exact';
    $('row-webp-samples').classList.toggle('hidden', !exact);
    $('row-webp-maxsamples').classList.toggle('hidden', exact);
};
for (const id of ['webp-projection', 'webp-fstop', 'webp-cameraend', 'webp-quality']) {
    $(id).addEventListener('input', updateRenderRows);
    $(id).addEventListener('change', updateRenderRows);
}

// the Render panel is the shown tab in its group (gates the render frustum + camera view)
const renderActive = (): boolean => panelActive('panel-render');

// show the WebP render camera as a frustum in the viewport while the Render tab is active
export const updateRenderFrustum = (): void => {
    if (!viewer) return;
    const m = /^(\d+)x(\d+)$/i.exec($<HTMLInputElement>('webp-resolution').value.trim());
    const aspect = m ? Number(m[1]) / Number(m[2]) : 16 / 9;
    const projection = projectionOf();
    viewer.setRenderFrustum(
        readVecField('webp-camera'),
        readVecField('webp-lookat'),
        Number($<HTMLInputElement>('webp-fov').value),
        aspect,
        renderActive() && projection !== 'equirect',
        projection === 'ortho' ? numOrUndef('webp-orthoheight') || autoOrthoHeight() : null
    );
    refreshCameraViewHint(); // show/hide the Camera-view placeholder with the Render tab
};
for (const id of [...vecFieldIds('webp-camera'), ...vecFieldIds('webp-lookat'), 'webp-fov', 'webp-orthoheight', 'webp-resolution', 'webp-projection']) {
    $(id).addEventListener('input', updateRenderFrustum);
    $(id).addEventListener('change', updateRenderFrustum);
}
// the render-camera scene item appears/disappears with the projection
$('webp-projection').addEventListener('change', () => rebuildSceneList());

// ---------- Render panel: render a WebP image ----------
renderRun.onclick = () => {
    const input = renderInput.value;
    if (!input) return showToast('Pick a file to render first', true);
    if (!panelValid('panel-render')) return;
    void runJob(() => api.startConvert({
        input,
        format: 'webp',
        options: {
            device: $<HTMLSelectElement>('render-device').value,
            image: webpImageOptions()
        }
    }), renderRun);
};
