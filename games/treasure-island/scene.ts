import * as THREE from 'three';
import { adaptiveResolution } from '../../resources/js/features/games/adaptive-resolution';
import type { Rules } from './wasm';

export function createScene(canvas: HTMLCanvasElement, rules: Rules) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#83d9dc');
    const camera = new THREE.OrthographicCamera(-12, 12, 10, -10, 0.1, 100);
    camera.position.set(0, 24, 23);
    camera.lookAt(0, 0, 0);

    const materials = new Map<string, THREE.MeshStandardMaterial>();
    function surface(color: string) {
        let material = materials.get(color);
        if (!material) {
            material = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true });
            materials.set(color, material);
        }
        return material;
    }

    function mesh(
        parent: THREE.Object3D,
        geometry: THREE.BufferGeometry,
        color: string,
        x: number,
        y: number,
        z: number,
    ) {
        const object = new THREE.Mesh(geometry, surface(color));
        object.position.set(x, y, z);
        parent.add(object);
        return object;
    }

    const sea = mesh(scene, new THREE.PlaneGeometry(80, 80), '#47b7c6', 0, -0.58, 0);
    sea.rotation.x = -Math.PI / 2;
    mesh(scene, new THREE.CylinderGeometry(10.2, 9.8, 0.7, 64), '#e9b96f', 0, -0.35, 0);
    mesh(scene, new THREE.CylinderGeometry(10.03, 10.03, 0.07, 64), '#ffe1a0', 0, -0.01, 0);
    mesh(scene, new THREE.CylinderGeometry(8.35, 8.35, 0.07, 64), '#83bc71', 0, 0.025, 0);
    const foam = mesh(scene, new THREE.TorusGeometry(10.48, 0.075, 6, 80), '#cff9ed', 0, -0.5, 0);
    foam.rotation.x = -Math.PI / 2;

    const dummy = new THREE.Object3D();

    const grass = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 8), surface('#afce81'), 16);
    for (let index = 0; index < 16; index++) {
        const angle = (index * Math.PI) / 8;
        const radius = 7.8 + (index % 3) * 0.35;
        const patchRadius = 0.28 + (index % 3) * 0.08;
        dummy.position.set(Math.cos(angle) * radius, 0.069, Math.sin(angle) * radius);
        dummy.rotation.set(-Math.PI / 2, 0, 0);
        dummy.scale.set(patchRadius, patchRadius, 1);
        dummy.updateMatrix();
        grass.setMatrixAt(index, dummy.matrix);
    }
    grass.instanceMatrix.needsUpdate = true;
    grass.computeBoundingSphere();
    if (grass.count > 0) scene.add(grass);

    const obstacleCount = rules.obstacleCount();
    if (obstacleCount > 0) {
        const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
        const rocks = new THREE.InstancedMesh(rockGeometry, surface('#808e91'), obstacleCount);
        const smallRocks = new THREE.InstancedMesh(rockGeometry, surface('#a6b3ab'), obstacleCount);
        for (let index = 0; index < obstacleCount; index++) {
            const x = rules.obstacleX(index);
            const z = rules.obstacleZ(index);
            const radius = rules.obstacleRadius(index);
            dummy.position.set(x, radius * 0.62, z);
            dummy.rotation.set(0, index * 1.3, 0);
            dummy.scale.set(radius, radius * 0.8, radius * 0.92);
            dummy.updateMatrix();
            rocks.setMatrixAt(index, dummy.matrix);
            dummy.position.set(x + 0.28, 0.23, z - 0.32);
            dummy.rotation.set(0, index, 0);
            dummy.scale.set(radius * 0.36, radius * 0.36, radius * 0.36);
            dummy.updateMatrix();
            smallRocks.setMatrixAt(index, dummy.matrix);
        }
        rocks.instanceMatrix.needsUpdate = true;
        rocks.computeBoundingSphere();
        smallRocks.instanceMatrix.needsUpdate = true;
        smallRocks.computeBoundingSphere();
        scene.add(rocks, smallRocks);
    }

    const targets = Array.from({ length: rules.targetCount() }, (_, index) => {
        const group = new THREE.Group();
        group.position.set(rules.targetX(index), 0, rules.targetZ(index));
        scene.add(group);
        const ring = mesh(group, new THREE.TorusGeometry(0.7, 0.065, 8, 24), '#fff4bf', 0, 0.1, 0);
        ring.rotation.x = -Math.PI / 2;
        const gem = mesh(group, new THREE.OctahedronGeometry(0.58, 0), '#ffc343', 0, 0.83, 0);
        gem.scale.y = 1.3;
        return { group, gem };
    });

    const avatar = new THREE.Group();
    scene.add(avatar);
    const shadow = mesh(avatar, new THREE.CircleGeometry(0.43, 20), '#4b875d', 0, 0.075, 0);
    shadow.rotation.x = -Math.PI / 2;
    mesh(avatar, new THREE.CapsuleGeometry(0.25, 0.28, 3, 12), '#236ca0', 0, 0.43, 0);
    mesh(avatar, new THREE.SphereGeometry(0.27, 12, 8), '#f4c28c', 0, 0.85, 0);
    mesh(avatar, new THREE.CylinderGeometry(0.38, 0.38, 0.08, 16), '#ffe1a0', 0, 1.05, 0);
    mesh(avatar, new THREE.CylinderGeometry(0.2, 0.25, 0.16, 16), '#dbab62', 0, 1.16, 0);
    mesh(avatar, new THREE.BoxGeometry(0.16, 0.23, 0.18), '#2b485a', -0.14, 0.19, 0);
    mesh(avatar, new THREE.BoxGeometry(0.16, 0.23, 0.18), '#2b485a', 0.14, 0.19, 0);

    const sun = new THREE.DirectionalLight('#fff0cb', 2.4);
    sun.position.set(-8, 14, 5);
    scene.add(sun, new THREE.HemisphereLight('#e5fbff', '#6e9972', 1.3));

    let previousX = rules.x();
    let previousZ = rules.z();
    let disposed = false;

    const resolution = adaptiveResolution(0.5);

    function draw(now: number, frameMs = 0) {
        if (disposed) return;
        const ratio = resolution(frameMs, window.devicePixelRatio);
        if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
        const x = rules.x();
        const z = rules.z();
        if (Math.hypot(x - previousX, z - previousZ) > 0.001) {
            avatar.rotation.y = Math.atan2(x - previousX, z - previousZ);
        }
        previousX = x;
        previousZ = z;
        avatar.position.set(x, 0, z);
        const collected = rules.collected();
        targets.forEach(({ group, gem }, index) => {
            group.visible = (collected & (1 << index)) === 0;
            gem.rotation.y = now * 0.001 + index;
            gem.position.y = 0.85 + Math.sin(now * 0.003 + index) * 0.12;
        });
        canvas.dataset.x = String(x);
        canvas.dataset.z = String(z);
        renderer.render(scene, camera);
    }

    function resize() {
        const width = Math.max(canvas.clientWidth, 1);
        const height = Math.max(canvas.clientHeight, 1);
        const aspect = width / height;
        const halfWidth = Math.max(11.4, 9 * aspect);
        camera.left = -halfWidth;
        camera.right = halfWidth;
        camera.top = halfWidth / aspect;
        camera.bottom = -halfWidth / aspect;
        camera.updateProjectionMatrix();
        renderer.setSize(width, height, false);
        draw(performance.now());
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    return {
        draw,
        dispose() {
            disposed = true;
            observer.disconnect();
            const geometries = new Set<THREE.BufferGeometry>();
            scene.traverse((object) => {
                if (object instanceof THREE.Mesh) geometries.add(object.geometry);
                if (object instanceof THREE.InstancedMesh) object.dispose();
            });
            geometries.forEach((geometry) => geometry.dispose());
            materials.forEach((material) => material.dispose());
            scene.clear();
            renderer.dispose();
        },
    };
}

export type IslandScene = ReturnType<typeof createScene>;
