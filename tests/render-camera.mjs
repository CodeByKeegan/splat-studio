// Exercise the viewer's camera copy, frustum, and gizmo against the CLI frame.
import assert from 'node:assert/strict';
import { Transform } from '@playcanvas/splat-transform';
import { AppBase, CameraComponentSystem, NullGraphicsDevice, RENDERTARGET_ORIGIN_TOP, Vec3 } from 'playcanvas';
import { createServer } from 'vite';

const app = await createServer({ server: { middlewareMode: true, hmr: false } });
try {
    const { SplatViewer } = await app.ssrLoadModule('/src/viewer.ts');
    const viewer = Object.create(SplatViewer.prototype);
    const position = new Vec3(6, 3, 5);
    const target = new Vec3(1, 2, -2);
    const forward = target.clone().sub(position).normalize();
    const rounded = ({ x, y, z }) => [x, y, z].map((value) => Math.round(value * 100) / 100);
    // Viewer uses R_x(180) on raw data. The CLI interprets the pose in the
    // world frame in which Transform.PLY puts the raw data (R_z(180)).
    const cli = (p) => rounded(Transform.PLY.transformPoint(new Vec3(p.x, -p.y, -p.z), new Vec3()));
    const camera = cli(position).join(','), lookAt = cli(target).join(',');
    assert.equal(camera, '-6,3,-5');
    assert.equal(lookAt, '-1,2,2');
    viewer.camera = { getPosition: () => position, forward };
    viewer.controls = { focusPoint: target };

    assert.deepEqual(viewer.cameraRenderPose(), { camera, lookAt });

    let frustumPosition, frustumTarget;
    viewer.renderCamNode = {
        setPosition: (value) => { frustumPosition = value; },
        lookAt: (value) => { frustumTarget = value; },
        getPosition: () => position,
        forward
    };
    viewer.setRenderFrustum(camera, lookAt, 60, 16 / 9, true);
    assert.deepEqual(rounded(frustumPosition), rounded(position));
    assert.deepEqual(rounded(frustumTarget), rounded(target));

    let emitted;
    viewer.onRenderCameraMove = (eye, at) => { emitted = [rounded(eye), rounded(at)]; };
    viewer.emitRenderCameraFromNode();
    assert.deepEqual(emitted, [cli(position), cli(target)]);
    console.log('Render camera copy, frustum, and gizmo agree with CLI coordinates.');

    const { CameraPreview } = await app.ssrLoadModule('/src/camera-preview.ts');
    const canvas = { id: 'camera-readback-test', width: 1, height: 2 };
    const engine = new AppBase(canvas);
    engine.init({ graphicsDevice: new NullGraphicsDevice(canvas), componentSystems: [CameraComponentSystem], resourceHandlers: [] });
    const preview = new CameraPreview(engine, () => ({
        camera: position, lookAt: target, fov: 60, aspect: 0.5, orthoHeight: null
    }));
    const image = { data: new Uint8ClampedArray(8) };
    let displayed;
    const previewCanvas = {
        getContext: () => ({
            createImageData: () => image,
            putImageData: ({ data }) => { displayed = [...data]; }
        })
    };
    try {
        preview.setup(previewCanvas, 1, 2);
        const rows = [255, 0, 0, 255, 0, 0, 255, 255]; // red above blue
        preview.tex.read = (_x, _y, _w, _h, { renderTarget }) => {
            assert.equal(renderTarget.origin, RENDERTARGET_ORIGIN_TOP);
            return Promise.resolve(new Uint8Array(rows));
        };
        engine.fire('update');
        await Promise.resolve();
        assert.deepEqual(displayed, rows);
    } finally {
        preview.teardown();
        engine.destroy();
    }
    console.log('Camera preview requests top-first rows and copies them without flipping.');
} finally {
    await app.close();
}
