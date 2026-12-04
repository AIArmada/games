import * as THREE from './node_modules/three/build/three.module.min.js';

export async function start() {
    const response = await fetch('./rules.wasm');
    if (!response.ok) throw new Error('Rules download failed');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
    const rules = instance.exports;
    rules.reset();

    const canvas = document.querySelector('#arena');
    const status = document.querySelector('#status');
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color().setRGB(0.77, 0.89, 0.95, THREE.SRGBColorSpace);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    camera.position.set(0, 12, 10);
    camera.lookAt(0, 0, 0);

    function material(r, g, b) {
        return new THREE.MeshStandardMaterial({ color: new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace) });
    }

    function mesh(geometry, surface, x, y, z) {
        const object = new THREE.Mesh(geometry, surface);
        object.position.set(x, y, z);
        scene.add(object);
        return object;
    }

    mesh(new THREE.BoxGeometry(10, 0.25, 10), material(0.28, 0.65, 0.48), 0, -0.15, 0);
    const cube = new THREE.BoxGeometry(0.65, 0.65, 0.65);
    const avatar = mesh(cube, material(0.2, 0.35, 0.85), 0, 0.33, 0);
    const gold = material(1, 0.72, 0.15);
    const targets = Array.from({ length: rules.target_count() }, (_, index) => {
        const object = mesh(cube, gold, rules.target_x(index), 0.55, rules.target_z(index));
        object.rotation.y = Math.PI / 4;
        return object;
    });
    const light = new THREE.DirectionalLight(0xffffff, 3);
    light.position.set(3, 8, 5);
    scene.add(light, new THREE.AmbientLight(0xffffff, 0.3));

    function resize() {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        renderer.setSize(width, height, false);
        camera.aspect = width / Math.max(height, 1);
        camera.updateProjectionMatrix();
    }

    const keys = new Set();
    const movement = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD']);
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    window.addEventListener(
        'keydown',
        (event) => {
            if (movement.has(event.code)) {
                event.preventDefault();
                keys.add(event.code);
            } else if (event.code === 'KeyR' && !event.repeat) {
                rules.reset();
            }
        },
        options,
    );
    window.addEventListener('keyup', (event) => keys.delete(event.code), options);
    window.addEventListener('blur', () => keys.clear(), options);
    window.addEventListener('resize', resize, options);
    resize();

    let previous = performance.now();
    function frame(now) {
        const elapsed = (now - previous) / 1000;
        previous = now;
        const horizontal =
            Number(keys.has('ArrowRight') || keys.has('KeyD')) - Number(keys.has('ArrowLeft') || keys.has('KeyA'));
        const vertical =
            Number(keys.has('ArrowDown') || keys.has('KeyS')) - Number(keys.has('ArrowUp') || keys.has('KeyW'));
        rules.advance(horizontal, vertical, elapsed);
        avatar.position.x = rules.x();
        avatar.position.z = rules.z();
        const collected = rules.collected();
        targets.forEach((target, index) => {
            target.visible = (collected & (1 << index)) === 0;
        });
        renderer.render(scene, camera);
        const text = rules.count() + ' / ' + rules.target_count();
        if (status.textContent !== text) status.textContent = text;
        status.dataset.x = String(rules.x());
        status.dataset.z = String(rules.z());
    }

    renderer.setAnimationLoop(frame);
    window.addEventListener(
        'pagehide',
        () => {
            renderer.setAnimationLoop(null);
            listeners.abort();
            const geometries = new Set();
            const materials = new Set();
            scene.traverse((object) => {
                if (object.isMesh) {
                    geometries.add(object.geometry);
                    materials.add(object.material);
                }
            });
            geometries.forEach((geometry) => geometry.dispose());
            materials.forEach((surface) => surface.dispose());
            renderer.dispose();
        },
        { once: true },
    );
}
