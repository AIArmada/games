import * as THREE from 'three';
import { adaptiveResolution } from '../../resources/js/features/games/adaptive-resolution';
import type { Rules } from './wasm';

const WIDTH = 6;
const SEGMENT = 4;
const center = (distance: number) => Math.sin(distance / 65) * 17 + Math.sin(distance / 31) * 4;
const elevation = (distance: number) => 5 + Math.sin(distance / 76) * 2.6 + Math.sin(distance / 27) * 0.7;
const angle = (distance: number) => -Math.atan2(center(distance + 1) - center(distance - 1), 2);
const point = (distance: number, offset = 0, height = 0) =>
    new THREE.Vector3(center(distance) + offset, elevation(distance) + height, -distance);

type Placement = { distance: number; offset: number; height: number; scale?: THREE.Vector3; rotation?: number };
export type Quality = 'standard' | 'low' | 'high';

export function createScene(canvas: HTMLCanvasElement, rules: Rules) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#9cdaee');
    scene.fog = new THREE.Fog('#b5e0e8', 65, 220);
    const camera = new THREE.PerspectiveCamera(61, 1, 0.2, 270);
    const materials = new Map<string, THREE.MeshStandardMaterial>();
    const geometries = new Set<THREE.BufferGeometry>();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let quality: Quality = 'standard';
    let disposed = false;

    function surface(color: string, glow = false) {
        const key = color + String(glow);
        let material = materials.get(key);
        if (!material) {
            material = new THREE.MeshStandardMaterial({
                color,
                roughness: 0.7,
                metalness: 0.08,
                ...(glow ? { emissive: color, emissiveIntensity: 0.85 } : {}),
            });
            materials.set(key, material);
        }
        return material;
    }

    const cube = new THREE.BoxGeometry(1, 1, 1);
    const sphere = new THREE.IcosahedronGeometry(1, 0);
    const cylinder = new THREE.CylinderGeometry(1, 1, 1, 10);
    const cone = new THREE.ConeGeometry(1, 1, 7);
    const wheelGeometry = new THREE.CylinderGeometry(0.42, 0.42, 0.32, 12);
    const disc = new THREE.CircleGeometry(1, 20);
    geometries.add(cube);
    geometries.add(sphere);
    geometries.add(cylinder);
    geometries.add(cone);
    geometries.add(wheelGeometry);
    geometries.add(disc);

    function mesh(
        parent: THREE.Object3D,
        geometry: THREE.BufferGeometry,
        color: string,
        x: number,
        y: number,
        z: number,
        sx = 1,
        sy = 1,
        sz = 1,
        glow = false,
    ) {
        const object = new THREE.Mesh(geometry, surface(color, glow));
        object.position.set(x, y, z);
        object.scale.set(sx, sy, sz);
        parent.add(object);
        geometries.add(geometry);
        return object;
    }

    function instances(geometry: THREE.BufferGeometry, color: string, placements: Placement[], glow = false) {
        const batch = new THREE.InstancedMesh(geometry, surface(color, glow), placements.length);
        const dummy = new THREE.Object3D();
        placements.forEach(({ distance, offset, height, scale, rotation }, index) => {
            dummy.position.copy(point(distance, offset, height));
            dummy.scale.copy(scale ?? new THREE.Vector3(1, 1, 1));
            dummy.rotation.set(0, rotation ?? angle(distance), 0);
            dummy.updateMatrix();
            batch.setMatrixAt(index, dummy.matrix);
        });
        batch.computeBoundingSphere();
        scene.add(batch);
        geometries.add(geometry);
        return batch;
    }

    function strip(left: number, right: number, lift: number, color: string) {
        const positions: number[] = [];
        const indices: number[] = [];
        for (let distance = -28; distance <= rules.length() + 52; distance += SEGMENT) {
            positions.push(...point(distance, left, lift).toArray(), ...point(distance, right, lift).toArray());
            const n = positions.length / 3 - 2;
            if (n >= 2) indices.push(n - 2, n - 1, n, n, n - 1, n + 1);
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        mesh(scene, geometry, color, 0, 0, 0);
    }

    const sea = mesh(scene, new THREE.PlaneGeometry(1000, 1000), '#46b5c3', 0, -1, -310);
    sea.rotation.x = -Math.PI / 2;
    strip(-WIDTH - 0.65, WIDTH + 0.65, -0.28, '#dce8e5');
    strip(-WIDTH, WIDTH, 0, '#344c63');
    for (const side of [-1, 1]) {
        strip(side * 5.65 - 0.075, side * 5.65 + 0.075, 0.025, '#f1f5e9');
        strip(side * 6.12 - 0.16, side * 6.12 + 0.16, 0.49, '#40e0d0');
    }

    const laneMarks: Placement[] = [];
    const railPosts: Placement[] = [];
    const pylons: Placement[] = [];
    const lamps: Placement[] = [];
    const lights: Placement[] = [];
    const blocks: Placement[] = [];
    const windows: Placement[] = [];
    const islandTrees: Placement[] = [];
    const islands: Placement[] = [];
    const waves: Placement[] = [];
    for (let distance = -20; distance <= rules.length() + 40; distance += 8) {
        for (const offset of [-2, 2]) {
            laneMarks.push({ distance, offset, height: 0.035, scale: new THREE.Vector3(0.1, 0.035, 3.8) });
        }
        for (const offset of [-6.2, 6.2]) {
            railPosts.push({ distance, offset, height: 0.22, scale: new THREE.Vector3(0.2, 0.55, 0.25) });
        }
        if (distance % 24 === 4) {
            const offset = distance % 48 === 4 ? -6.8 : 6.8;
            lamps.push({ distance, offset, height: 2.5, scale: new THREE.Vector3(0.14, 5, 0.14) });
            lights.push({
                distance,
                offset: offset * 0.91,
                height: 5,
                scale: new THREE.Vector3(1.1, 0.16, 0.5),
            });
            const depth = elevation(distance) + 1;
            pylons.push({ distance, offset: 0, height: -depth / 2, scale: new THREE.Vector3(2.4, depth, 2.4) });
        }
        if (distance % 16 === 12) {
            const t = distance / 16;
            const side = t % 2 < 1 ? 1 : -1;
            const offset = side * (26 + 6 * Math.sin(t * 2));
            if (distance > 180 && distance < 410) {
                const height = 7 + 16 * (0.5 + 0.5 * Math.sin(t * 1.73));
                blocks.push({
                    distance,
                    offset,
                    height: height / 2 - elevation(distance),
                    scale: new THREE.Vector3(5, height, 6),
                });
                windows.push({
                    distance: distance + 3.05,
                    offset,
                    height: height * 0.58 - elevation(distance),
                    scale: new THREE.Vector3(3.8, height * 0.63, 0.12),
                });
            } else {
                islands.push({
                    distance,
                    offset,
                    height: -elevation(distance) - 0.4,
                    scale: new THREE.Vector3(9, 1.7, 12),
                    rotation: t,
                });
                islandTrees.push({
                    distance,
                    offset,
                    height: 3.5 - elevation(distance),
                    scale: new THREE.Vector3(2.4, 6, 2.4),
                });
            }
        }
        waves.push({
            distance,
            offset: 12 + 4 * Math.sin(distance),
            height: -elevation(distance) - 0.95,
            scale: new THREE.Vector3(4, 0.02, 0.3),
        });
    }
    instances(cube, '#d8e9ed', laneMarks);
    instances(cube, '#b7d0d6', railPosts);
    instances(cube, '#bcced0', pylons);
    instances(cube, '#526e7d', lamps);
    instances(cube, '#fff4c4', lights, true);
    instances(cube, '#a5c9d4', blocks);
    instances(cube, '#4a829d', windows);
    instances(sphere, '#92c57c', islands);
    instances(cone, '#39896f', islandTrees);
    instances(cube, '#85d6d9', waves);

    for (const distance of [80, 240, 470]) {
        for (const side of [-1, 1]) {
            const mountain = mesh(scene, cone, side < 0 ? '#7da7b3' : '#9abbb5', 0, 0, 0, 28, 34, 28);
            mountain.position.copy(point(distance, side * 90, 8));
        }
    }
    const sun = mesh(scene, new THREE.SphereGeometry(16, 20, 12), '#fff4b8', 104, 76, -550, 1, 1, 1, true);
    sun.material.fog = false;
    const key = new THREE.DirectionalLight('#fff1d5', 2.4);
    key.position.set(-20, 38, 16);
    scene.add(key, new THREE.HemisphereLight('#ecfbff', '#568f98', 1.65));

    function anchor(distance: number, lane: number) {
        const group = new THREE.Group();
        group.position.copy(point(distance, lane));
        group.rotation.y = angle(distance);
        scene.add(group);
        return group;
    }

    const gates = Array.from({ length: rules.gateCount() }, (_, index) => {
        const group = anchor(rules.gateDistance(index), rules.gateLane(index));
        for (const side of [-1, 1]) {
            mesh(group, cube, '#0f877f', side * 1.85, 1.5, 0, 0.24, 3.0, 0.3);
            mesh(group, cube, '#8bfff1', side * 1.85, 1.65, -0.2, 0.08, 2.65, 0.08, true);
        }
        mesh(group, cube, '#8bfff1', 0, 3, 0, 3.9, 0.2, 0.35, true);
        const gem = mesh(group, sphere, '#a9fff0', 0, 2.05, 0, 0.48, 0.72, 0.48, true);
        mesh(group, cube, '#42ebcf', 0, 0.025, 0, 3.7, 0.05, 1.7, true);
        return { group, gem };
    });
    const hazards = Array.from({ length: rules.hazardCount() }, (_, index) => {
        const group = anchor(rules.hazardDistance(index), rules.hazardLane(index));
        mesh(group, cube, '#e55b35', 0, 0.48, 0, 2.7, 0.9, 0.8);
        for (const x of [-0.9, 0, 0.9]) {
            const stripe = mesh(group, cube, '#fff1cf', x, 0.48, 0.43, 0.3, 0.82, 0.04);
            stripe.rotation.z = -0.28;
        }
        return group;
    });

    const finish = anchor(rules.length(), 0);
    for (const side of [-1, 1]) {
        mesh(finish, cube, '#eff6f0', side * 5.7, 2.1, 0, 0.45, 4.2, 0.5);
    }
    mesh(finish, cube, '#183953', 0, 4.1, 0, 12, 0.7, 0.6);
    for (let i = 0; i < 12; i++) {
        for (let row = 0; row < 2; row++) {
            mesh(finish, cube, (i + row) % 2 ? '#fbfff4' : '#183953', i - 5.5, 0.035, row - 0.5, 1, 0.06, 1);
        }
    }

    function car(color: string, player = false) {
        const group = new THREE.Group();
        scene.add(group);
        const shadow = mesh(group, disc, '#192d3b', 0, 0.035, 0, 1.13, 2.15, 1);
        shadow.rotation.x = -Math.PI / 2;
        mesh(group, cube, '#172c40', 0, 0.37, 0, 1.82, 0.28, 3.4);
        mesh(group, cube, color, 0, 0.65, 0.1, 1.8, 0.56, 3.35);
        mesh(group, cube, color, 0, 0.82, -1.2, 1.55, 0.28, 1.0);
        const cockpit = mesh(group, cube, '#183e56', 0, 1.1, -0.04, 1.12, 0.52, 1.24);
        cockpit.rotation.x = 0.09;
        mesh(group, cube, '#8adbe6', 0, 1.25, -0.17, 0.95, 0.14, 0.92);
        mesh(group, cube, '#fcf4d7', 0, 0.96, -1.15, 0.22, 0.035, 0.96);
        mesh(group, cube, '#25394c', 0, 1.13, 1.55, 2.04, 0.12, 0.48);
        for (const side of [-1, 1]) {
            mesh(group, cube, '#24394a', side * 0.66, 0.95, 1.52, 0.15, 0.48, 0.22);
            mesh(group, cube, '#fff4cd', side * 0.61, 0.73, -1.69, 0.34, 0.16, 0.06, true);
            mesh(group, cube, '#ff5b45', side * 0.65, 0.75, 1.8, 0.36, 0.13, 0.05, true);
            for (const z of [-1.02, 1.12]) {
                const wheel = mesh(group, wheelGeometry, '#172735', side * 0.96, 0.43, z);
                wheel.rotation.z = Math.PI / 2;
                const rim = mesh(group, cylinder, '#8099a8', side * 1.14, 0.43, z, 0.2, 0.05, 0.2);
                rim.rotation.z = Math.PI / 2;
            }
        }
        const boost = mesh(group, cone, '#76fff2', 0, 0.42, 2.32, 0.36, 1.3, 0.36, true);
        boost.rotation.x = Math.PI / 2;
        boost.visible = false;
        if (!player) group.scale.setScalar(0.94);
        return { group, boost };
    }

    const player = car('#ffbf32', true);
    const rivals = ['#e55d58', '#39c7d6', '#9c7de9'].map((color) => car(color));
    let previousLateral = 0;

    const resolution = adaptiveResolution();

    let district: ReturnType<typeof instances>[] = [];
    let loading = false;
    let failed = false;
    const glass = surface('#c5dce4');
    function releaseFacade() {
        if (!glass.map) return;
        glass.map.dispose();
        glass.map = null;
        glass.needsUpdate = true;
        delete canvas.dataset.facade;
    }

    async function loadDistrict() {
        loading = true;
        try {
            if (!district.length) {
                const { harbour } = await import('./harbour');
                if (disposed || quality === 'low') return;
                const { towers, roofs } = harbour(elevation);
                district = [instances(cube, '#c5dce4', towers), instances(cube, '#eead75', roofs)];
                canvas.dataset.district = 'ready';
            }
            if (quality === 'high' && !glass.map) {
                const { facade } = await import('./facade');
                if (disposed || quality !== 'high') return;
                glass.map = facade();
                glass.needsUpdate = true;
                canvas.dataset.facade = 'ready';
            }
        } catch {
            failed = true;
        } finally {
            loading = false;
        }
    }

    function draw(now: number, frameMs = 0) {
        if (disposed) return;
        const ratio = resolution(frameMs, window.devicePixelRatio, quality === 'low');
        if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
        const distance = rules.distance();
        if (
            distance >= 10 &&
            distance < 425 &&
            quality !== 'low' &&
            !loading &&
            !failed &&
            (!district.length || (quality === 'high' && !glass.map))
        )
            void loadDistrict();
        const lateral = rules.lateral();
        player.group.position.copy(point(distance, lateral, 0.05));
        const steer = THREE.MathUtils.clamp((lateral - previousLateral) * 0.8, -0.18, 0.18);
        player.group.rotation.set(0, angle(distance) - steer, -steer * 0.5);
        previousLateral = lateral;
        player.boost.visible = Boolean(rules.boosting());
        player.boost.scale.y = 1.3 + (reduceMotion ? 0 : Math.sin(now * 0.018) * 0.25);
        rivals.forEach(({ group }, index) => {
            const rivalDistance = rules.rivalDistance(index);
            group.position.copy(point(rivalDistance, rules.rivalLateral(index), 0.05));
            group.rotation.y = angle(rivalDistance);
        });
        const collected = rules.gates();
        gates.forEach(({ group, gem }, index) => {
            group.visible = (collected & (1 << index)) === 0;
            gem.rotation.y = reduceMotion ? 0 : now * 0.0015 + index;
        });
        hazards.forEach((group, index) => {
            group.visible = (rules.hits() & (1 << index)) === 0;
        });
        sun.position.copy(point(distance + 178, 63, 53));
        const behind = point(distance - 10, lateral * 0.55, 5.6);
        const target = point(distance + 20, lateral * 0.18, 0.8);
        camera.position.copy(behind);
        camera.lookAt(target);
        const fov = reduceMotion ? 61 : 61 + (rules.boosting() ? 5 : 0);
        if (camera.fov !== fov) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
        }
        canvas.dataset.distance = String(distance);
        canvas.dataset.lateral = String(lateral);
        canvas.dataset.speed = String(rules.speed());
        renderer.render(scene, camera);
    }

    function resize() {
        const width = Math.max(canvas.clientWidth, 1);
        const height = Math.max(canvas.clientHeight, 1);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        draw(performance.now());
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return {
        draw,
        quality(value: Quality) {
            quality = value;
            failed = false;
            for (const batch of district) batch.visible = value !== 'low';
            if (value !== 'high') releaseFacade();
            resize();
        },
        dispose() {
            disposed = true;
            releaseFacade();
            delete canvas.dataset.district;
            observer.disconnect();
            scene.traverse((object) => {
                if (object instanceof THREE.InstancedMesh) object.dispose();
            });
            geometries.forEach((geometry) => geometry.dispose());
            materials.forEach((material) => material.dispose());
            scene.clear();
            renderer.dispose();
        },
    };
}

export type RaceScene = ReturnType<typeof createScene>;
