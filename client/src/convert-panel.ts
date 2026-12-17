// Export (convert) panel: format-driven rows, encode-time filter options, the
// Export run, and the optional-filter row toggles shared with region-panel.
import * as api from './api';
import { $, convertInput, convertFormat, convertRun } from './dom';
import { showToast, panelValid } from './ui';
import { runJob } from './jobs';
import { filesRefreshHooks } from './files-panel';
import { currentGenParams } from './generate-panel';

const RUN_LABELS: Record<string, string> = {
    'sog': 'Export → SOG bundle',
    'sog-unbundled': 'Export → SOG folder',
    'ply': 'Export → PLY',
    'compressed-ply': 'Export → Compressed PLY',
    'spz': 'Export → SPZ',
    'glb': 'Export → GLB',
    'csv': 'Export → CSV',
    'html': 'Export → HTML viewer'
};

const shPalette = $<HTMLSelectElement>('convert-sh-palette');
const convertDevice = $<HTMLSelectElement>('convert-device');
// --sh-color-error per automatic palette choice; '' = CLI default
export const SH_COLOR_ERROR: Record<string, number> = { fine: 2, small: 10 };

export const updateConvertRows = (): void => {
    const f = convertFormat.value;
    const isSog = f === 'sog' || f === 'sog-unbundled' || f === 'html';
    $('row-sog-encode').classList.toggle('hidden', !isSog);
    $('row-sog-effort').classList.toggle('hidden', !isSog);
    const isSogFile = isSog && f !== 'html';
    shPalette.querySelector<HTMLOptionElement>('option[value="fixed"]')!.disabled = !isSogFile;
    if (isSog && !isSogFile && shPalette.value === 'fixed') {
        shPalette.value = '';
        shPalette.dispatchEvent(new Event('change', { bubbles: true })); // persist the reset
    }
    const fixed = shPalette.value === 'fixed';
    $('row-sog-palette').classList.toggle('hidden', !isSog || !(fixed || convertDevice.value === 'cpu'));
    $('field-palette-size').classList.toggle('hidden', !fixed);
    $('row-sog-version').classList.toggle('hidden', !isSogFile);
    $('row-ply-compat').classList.toggle('hidden', f !== 'ply');
    $('row-spz-version').classList.toggle('hidden', f !== 'spz');
    $('html-rows').classList.toggle('hidden', f !== 'html');
    if (!convertRun.disabled) convertRun.textContent = RUN_LABELS[f] ?? 'Export';
};
convertFormat.onchange = updateConvertRows;
for (const el of [shPalette, convertDevice]) el.addEventListener('change', updateConvertRows);

// an .lcc / .lcc2 / lod-meta.json input reveals the LOD-select row
export const updateInputRows = (): void => {
    const lower = convertInput.value.toLowerCase();
    $('row-lod-select').classList.toggle('hidden', !(lower.endsWith('.lcc') || lower.endsWith('.lcc2') || lower.endsWith('lod-meta.json')));
};
convertInput.onchange = updateInputRows;
filesRefreshHooks.push(updateInputRows); // input rows track the file listing

// the Convert-panel encode-time filter fields, applied on the Convert run
const convertFilterOptions = () => ({
    filterHarmonics: $<HTMLSelectElement>('convert-harmonics').value,
    filterValue: $<HTMLInputElement>('filter-value-on').checked
        ? { column: $<HTMLSelectElement>('fv-column').value, comparator: $<HTMLSelectElement>('fv-cmp').value, value: Number($<HTMLInputElement>('fv-value').value) }
        : undefined,
    filterFloaters: $<HTMLInputElement>('filter-floaters-on').checked
        ? { size: $<HTMLInputElement>('ff-size').value, opacity: $<HTMLInputElement>('ff-op').value, min: $<HTMLInputElement>('ff-min').value }
        : undefined,
    mortonOrder: $<HTMLInputElement>('convert-morton').checked
});

convertRun.onclick = () => {
    const input = convertInput.value;
    if (!input) return showToast('Pick an input file first', true);
    if (!panelValid('panel-convert')) return;
    const format = convertFormat.value;
    const isSogFile = format === 'sog' || format === 'sog-unbundled';
    void runJob(() => api.startConvert({
        input,
        format,
        options: {
            iterations: Number($<HTMLInputElement>('convert-iterations').value),
            shColorError: SH_COLOR_ERROR[shPalette.value],
            shPaletteSize: isSogFile && shPalette.value === 'fixed' ? Number($<HTMLSelectElement>('convert-palette-size').value) : undefined,
            sogVersion: isSogFile && $<HTMLSelectElement>('convert-sog-version').value === '2' ? 2 : undefined,
            plyCompat: format === 'ply' ? ($<HTMLSelectElement>('convert-ply-compat').value || undefined) as 'logit' | 'inria' | undefined : undefined,
            maxWorkers: Number($<HTMLInputElement>('convert-max-workers').value),
            webpEffort: $<HTMLInputElement>('convert-webp-max').checked ? 9 : undefined,
            spzVersion: Number($<HTMLSelectElement>('convert-spz-version').value),
            decimate: $<HTMLInputElement>('convert-decimate').value.trim(),
            decimateAlgorithm: $<HTMLSelectElement>('convert-decimate-algo').value as 'adaptive' | 'uniform',
            scratchDir: $<HTMLInputElement>('scratch-dir').value.trim(),
            filterNaN: $<HTMLInputElement>('convert-filter-nan').checked,
            device: $<HTMLSelectElement>('convert-device').value,
            verbose: $<HTMLInputElement>('convert-verbose').checked,
            unbundled: $<HTMLInputElement>('convert-unbundled').checked,
            viewerSettings: $<HTMLInputElement>('convert-viewer-settings').value.trim(),
            lodSelect: $<HTMLInputElement>('convert-lod-select').value.trim(),
            ...convertFilterOptions(),
            params: currentGenParams()
        }
    }), convertRun, $<HTMLInputElement>('convert-autoload').checked);
};

// Reveal each optional filter's inputs only when its checkbox is on. The region
// pair lives on the Collision panel — region-panel registers those listeners so
// its listener order (row-toggle → seeding → estimate) is preserved.
const ACTION_TOGGLES: [string, string][] = [
    ['filter-value-on', 'filter-value-rows'],
    ['filter-floaters-on', 'filter-floaters-rows'],
    ['region-box-on', 'region-box-rows'],
    ['region-sphere-on', 'region-sphere-rows']
];
export const syncActionRows = (): void => {
    for (const [cb, rows] of ACTION_TOGGLES) $(rows).classList.toggle('hidden', !$<HTMLInputElement>(cb).checked);
};
for (const cb of ['filter-value-on', 'filter-floaters-on']) $(cb).addEventListener('change', syncActionRows);
syncActionRows();
