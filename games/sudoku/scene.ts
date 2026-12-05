import * as THREE from 'three';

export type Cell = {
    value: number;
    given: boolean;
    notes: number;
    conflict: boolean;
    incorrect: boolean;
};

export type HitArea = { left: number; top: number; width: number; height: number };
export type Quality = 'standard' | 'low';

const COUNT = 81;
const coordinate = (n: number) => (n - 4) * 1.04 + (Math.floor(n / 3) - 1) * 0.17;
const row = (index: number) => Math.floor(index / 9);
const col = (index: number) => index % 9;
const box = (index: number) => Math.floor(row(index) / 3) * 3 + Math.floor(col(index) / 3);
const related = (a: number, b: number) => row(a) === row(b) || col(a) === col(b) || box(a) === box(b);

const units = [
    ...Array.from({ length: 9 }, (_, n) => Array.from({ length: 9 }, (_, i) => n * 9 + i)),
    ...Array.from({ length: 9 }, (_, n) => Array.from({ length: 9 }, (_, i) => i * 9 + n)),
    ...Array.from({ length: 9 }, (_, n) =>
        Array.from({ length: 9 }, (_, i) => (Math.floor(n / 3) * 3 + Math.floor(i / 3)) * 9 + (n % 3) * 3 + (i % 3)),
    ),
];

export function completedUnits(cells: Cell[]) {
    return units.map((unit) => unit.every((index) => cells[index].value !== 0 && !cells[index].conflict));
}

function roundedSlab(width: number, length: number, depth: number, radius: number, bevel: number) {
    const x = -width / 2;
    const y = -length / 2;
    const shape = new THREE.Shape();
    shape.moveTo(x + radius, y);
    shape.lineTo(x + width - radius, y);
    shape.quadraticCurveTo(x + width, y, x + width, y + radius);
    shape.lineTo(x + width, y + length - radius);
    shape.quadraticCurveTo(x + width, y + length, x + width - radius, y + length);
    shape.lineTo(x + radius, y + length);
    shape.quadraticCurveTo(x, y + length, x, y + length - radius);
    shape.lineTo(x, y + radius);
    shape.quadraticCurveTo(x, y, x + radius, y);
    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        bevelSegments: 2,
        curveSegments: 4,
        steps: 1,
    });
    geometry.rotateX(-Math.PI / 2);
    geometry.computeVertexNormals();
    return geometry;
}

function colorTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas text rendering is unavailable');
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    return { context, texture };
}

function paintDigit(context: CanvasRenderingContext2D, cell: Cell, ink: string) {
    context.clearRect(0, 0, 128, 128);
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = ink;
    if (cell.value) {
        context.font = 'bold 94px system-ui, sans-serif';
        context.fillText(String(cell.value), 64, 66);
    } else if (cell.notes) {
        context.font = 'bold 29px system-ui, sans-serif';
        for (let n = 1; n <= 9; n++) {
            if (cell.notes & (1 << (n - 1))) {
                context.fillText(String(n), 24 + ((n - 1) % 3) * 40, 25 + Math.floor((n - 1) / 3) * 39);
            }
        }
    } else {
        context.fillStyle = 'rgba(31, 103, 92, .16)';
        context.beginPath();
        context.arc(64, 64, 5, 0, Math.PI * 2);
        context.fill();
    }
}

export function createScene(canvas: HTMLCanvasElement, onLayout: (areas: HitArea[]) => void) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dceee7');
    const camera = new THREE.OrthographicCamera(-6, 6, 5, -5, 0.1, 80);
    camera.position.set(0, 17, 11);
    camera.lookAt(0, -0.1, 0);
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    const textures = new Set<THREE.Texture>();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let quality: Quality = 'standard';
    let disposed = false;
    let frame = 0;
    let until = 0;
    let celebration = -Infinity;
    let previous: Cell[] = [];
    let previousUnits: boolean[] = [];
    let selected = -1;

    function surface(color: string, metalness = 0.05, roughness = 0.38) {
        const material = new THREE.MeshStandardMaterial({ color, metalness, roughness });
        materials.add(material);
        return material;
    }

    function geometry<T extends THREE.BufferGeometry>(value: T) {
        geometries.add(value);
        return value;
    }

    function mesh(parent: THREE.Object3D, shape: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
        const object = new THREE.Mesh(shape, material);
        object.position.set(x, y, z);
        parent.add(object);
        return object;
    }

    const gold = surface('#d5a94a', 0.55, 0.28);
    const deepJade = surface('#276e66', 0.18, 0.36);
    const lightJade = surface('#91bda5', 0.12, 0.32);
    const porcelain = surface('#f3e7ca', 0.12, 0.4);
    const tileEdge = surface('#368a7d', 0.25, 0.32);

    const ground = mesh(scene, geometry(new THREE.PlaneGeometry(80, 80)), surface('#dceee6', 0, 0.95), 0, -1.26, 0);
    ground.rotation.x = -Math.PI / 2;

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 128;
    const shadowContext = shadowCanvas.getContext('2d');
    if (!shadowContext) throw new Error('Canvas shadows unavailable');
    const gradient = shadowContext.createRadialGradient(64, 64, 11, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(30,75,70,0.38)');
    gradient.addColorStop(0.52, 'rgba(30,75,70,0.22)');
    gradient.addColorStop(1, 'rgba(30,75,70,0)');
    shadowContext.fillStyle = gradient;
    shadowContext.fillRect(0, 0, 128, 128);
    const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    textures.add(shadowTexture);
    const shadowMaterial = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false });
    materials.add(shadowMaterial);
    const shadow = mesh(scene, geometry(new THREE.PlaneGeometry(14.4, 14.4)), shadowMaterial, 0, -1.24, 0.4);
    shadow.rotation.x = -Math.PI / 2;

    mesh(scene, geometry(roundedSlab(10.12, 10.12, 0.38, 0.54, 0.16)), deepJade, 0, -0.93, 0);
    mesh(scene, geometry(roundedSlab(10.02, 10.02, 0.1, 0.5, 0.07)), gold, 0, -0.44, 0);
    mesh(scene, geometry(roundedSlab(9.87, 9.87, 0.18, 0.47, 0.08)), porcelain, 0, -0.31, 0);
    mesh(scene, geometry(roundedSlab(9.66, 9.66, 0.12, 0.32, 0.05)), deepJade, 0, -0.08, 0);

    const plinth = geometry(roundedSlab(3.02, 3.02, 0.12, 0.19, 0.065));
    const plinthTrim = geometry(roundedSlab(3.06, 3.06, 0.05, 0.2, 0.045));
    for (let z = 0; z < 3; z++) {
        for (let x = 0; x < 3; x++) {
            const px = coordinate(x * 3 + 1);
            const pz = coordinate(z * 3 + 1);
            mesh(scene, plinthTrim, gold, px, 0.06, pz);
            mesh(scene, plinth, (x + z) % 2 ? lightJade : porcelain, px, 0.14, pz);
        }
    }

    const tileShape = geometry(roundedSlab(0.85, 0.85, 0.2, 0.13, 0.055));
    const tileUnder = geometry(roundedSlab(0.87, 0.87, 0.065, 0.14, 0.035));
    const digitPlane = geometry(new THREE.PlaneGeometry(0.79, 0.79));
    const tiles = Array.from({ length: COUNT }, (_, index) => {
        const group = new THREE.Group();
        const x = coordinate(col(index));
        const z = coordinate(row(index));
        group.position.set(x, 0.33, z);
        scene.add(group);
        mesh(group, tileUnder, tileEdge, 0, -0.045, 0);
        const material = surface('#cce5d4', 0.12, 0.29);
        material.emissive = new THREE.Color('#5ef4c2');
        material.emissiveIntensity = 0;
        mesh(group, tileShape, material);
        const { context, texture } = colorTexture();
        textures.add(texture);
        const digitMaterial = new THREE.MeshBasicMaterial({
            map: texture,
            transparent: true,
            depthWrite: false,
            toneMapped: false,
        });
        materials.add(digitMaterial);
        const digit = mesh(group, digitPlane, digitMaterial, 0, 0.258, 0);
        digit.rotation.x = -Math.PI / 2;
        return {
            group,
            material,
            context,
            texture,
            x,
            z,
            lift: 0,
            from: 0,
            target: 0,
            changed: 0,
            pulse: -Infinity,
            paint: '',
        };
    });

    const gemGeometry = geometry(new THREE.OctahedronGeometry(0.37, 0));
    const gemMaterials = [
        surface('#8be5c7', 0.34, 0.18),
        surface('#f0cc76', 0.48, 0.23),
        surface('#b4a1e8', 0.25, 0.25),
    ];
    const gems = [
        [-5.38, 0.32, -4.75],
        [5.38, 0.45, -3.8],
        [-5.43, 0.2, 3.4],
        [5.45, 0.4, 4.3],
        [-5.23, 0.0, -2.95],
        [5.22, 0.0, 2.7],
    ].map(([x, y, z], index) => {
        const object = mesh(scene, gemGeometry, gemMaterials[index % gemMaterials.length], x, y, z);
        object.rotation.set(index * 0.23, index * 0.8, 0.12);
        object.scale.set(0.7, 1.55, 0.7);
        return object;
    });

    const ringGeometry = geometry(new THREE.TorusGeometry(5.55, 0.018, 6, 96));
    const ring = mesh(scene, ringGeometry, surface('#b6cdb1', 0.4, 0.5), 0, -1.18, 0);
    ring.rotation.x = -Math.PI / 2;
    const outerRing = mesh(scene, geometry(new THREE.TorusGeometry(5.83, 0.012, 6, 96)), gold, 0, -1.19, 0);
    outerRing.rotation.x = -Math.PI / 2;

    scene.add(new THREE.HemisphereLight('#fff8e9', '#8fbcae', 2.1));
    const sunlight = new THREE.DirectionalLight('#fff5d8', 2.7);
    sunlight.position.set(-7, 13, 7);
    scene.add(sunlight);
    const rim = new THREE.DirectionalLight('#c3ddff', 1.5);
    rim.position.set(7, 9, -9);
    scene.add(rim);

    const sparkleGeometry = geometry(new THREE.OctahedronGeometry(0.1));
    const sparkleMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false });
    materials.add(sparkleMaterial);
    const sparkles = new THREE.InstancedMesh(sparkleGeometry, sparkleMaterial, 96);
    const sparkleColors = ['#e3ab3f', '#58bfa7', '#9a8ce7', '#fff5b8'];
    for (let i = 0; i < sparkles.count; i++) sparkles.setColorAt(i, new THREE.Color(sparkleColors[i % 4]));
    sparkles.visible = false;
    sparkles.frustumCulled = false;
    scene.add(sparkles);
    const dummy = new THREE.Object3D();

    function render(now: number) {
        if (disposed) return;
        const elapsed = now - celebration;
        for (const [index, tile] of tiles.entries()) {
            const progress = reduced ? 1 : Math.min(1, Math.max(0, (now - tile.changed) / 220));
            const easing = 1 - (1 - progress) ** 3;
            tile.lift = THREE.MathUtils.lerp(tile.from, tile.target, easing);
            const wave = now - tile.pulse;
            const bounce = reduced || wave < 0 || wave > 620 ? 0 : Math.sin((wave / 620) * Math.PI) * 0.25;
            const victory = elapsed - (row(index) + col(index)) * 48;
            const rise = reduced || victory < 0 || victory > 900 ? 0 : Math.sin((victory / 900) * Math.PI) * 0.72;
            tile.group.position.y = 0.33 + tile.lift + bounce + rise;
            tile.material.emissiveIntensity = Math.max(bounce * 1.9, rise * 0.85, index === selected ? 0.045 : 0);
        }
        sparkles.visible = !reduced && elapsed >= 0 && elapsed < 2400;
        if (sparkles.visible) {
            const t = elapsed / 2400;
            for (let i = 0; i < sparkles.count; i++) {
                const theta = i * 2.399963;
                const radius = 1.2 + t * (4.0 + (i % 7) * 0.25);
                const height = 0.8 + Math.sin(Math.PI * t) * (1.8 + (i % 5) * 0.62);
                dummy.position.set(Math.cos(theta) * radius, height, Math.sin(theta) * radius);
                dummy.rotation.set(i + t * 5, theta + t * 6, t * 3);
                dummy.scale.setScalar((1 - t) * (0.75 + (i % 4) * 0.19));
                dummy.updateMatrix();
                sparkles.setMatrixAt(i, dummy.matrix);
            }
            sparkles.instanceMatrix.needsUpdate = true;
        }
        if (!reduced && elapsed >= 0 && elapsed < 2400) {
            gems.forEach((gem, i) => {
                gem.rotation.y = i * 0.8 + elapsed * 0.002;
            });
        }
        renderer.render(scene, camera);
    }

    function tick(now: number) {
        frame = 0;
        render(now);
        if (!disposed && now < until) frame = requestAnimationFrame(tick);
    }

    function schedule(duration = 0) {
        if (disposed) return;
        const now = performance.now();
        until = Math.max(until, now + (reduced ? 0 : duration));
        if (!frame) tick(now);
    }

    function resize() {
        if (disposed) return;
        const width = Math.max(canvas.clientWidth, 1);
        const height = Math.max(canvas.clientHeight, 1);
        renderer.setPixelRatio(quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(width, height, false);
        const aspect = width / height;
        const halfWidth = Math.max(5.92, 4.85 * aspect);
        camera.left = -halfWidth;
        camera.right = halfWidth;
        camera.top = halfWidth / aspect;
        camera.bottom = -halfWidth / aspect;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        const point = (x: number, y: number, z: number) => {
            const v = new THREE.Vector3(x, y, z).project(camera);
            return { x: (v.x + 1) * 50, y: (1 - v.y) * 50 };
        };
        onLayout(
            tiles.map(({ x, z }) => {
                const a = point(x - 0.49, 0.62, z - 0.49);
                const b = point(x + 0.49, 0.62, z + 0.49);
                return { left: a.x, top: a.y, width: b.x - a.x, height: b.y - a.y };
            }),
        );
        schedule();
    }

    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    resize();

    function update(cells: Cell[], selection: number, checked: boolean, finished: boolean) {
        const now = performance.now();
        const nextUnits = completedUnits(cells);
        const first = previous.length === 0;
        const reset =
            !first &&
            cells.some(
                (cell, index) =>
                    cell.given !== previous[index].given || (cell.given && cell.value !== previous[index].value),
            );
        if (reset) {
            celebration = -Infinity;
            tiles.forEach((tile) => {
                tile.pulse = -Infinity;
            });
        }
        const newlyComplete = new Set<number>();
        if (!first && !reset) {
            nextUnits.forEach((complete, index) => {
                if (complete && !previousUnits[index]) units[index].forEach((cell) => newlyComplete.add(cell));
            });
        }
        for (const [index, cell] of cells.entries()) {
            const tile = tiles[index];
            const active = selection === index;
            const peer = selection >= 0 && related(index, selection);
            const same = selection >= 0 && cell.value > 0 && cells[selection].value === cell.value;
            const bad = cell.conflict || (checked && cell.incorrect);
            const completeBox = nextUnits[18 + box(index)];
            const color = bad
                ? '#f6b2a1'
                : active
                  ? '#f6cf72'
                  : completeBox
                    ? '#b7ead0'
                    : same
                      ? '#d1edd6'
                      : cell.given
                        ? '#fff2d5'
                        : peer
                          ? '#c1e5ce'
                          : cell.value
                            ? '#d9eee1'
                            : '#b9d7cb';
            const ink = bad ? '#8f2e28' : cell.given ? '#244f47' : '#126554';
            const key = [cell.value, cell.notes, ink].join(':');
            if (tile.paint !== key) {
                paintDigit(tile.context, cell, ink);
                tile.texture.needsUpdate = true;
                tile.paint = key;
            }
            tile.material.color.set(color);
            const target = active ? 0.11 : 0;
            if (tile.target !== target) {
                tile.from = tile.lift;
                tile.target = target;
                tile.changed = now;
            }
            if (
                (!first && !reset && cell.value !== previous[index].value && cell.value !== 0) ||
                newlyComplete.has(index)
            ) {
                tile.pulse = now + (newlyComplete.has(index) ? (row(index) + col(index)) * 22 : 0);
            }
        }
        if (finished && (first || reset || !previous.every((cell) => cell.value && !cell.conflict))) celebration = now;
        selected = selection;
        previous = cells.map((cell) => ({ ...cell }));
        previousUnits = nextUnits;
        schedule(finished ? 2450 : newlyComplete.size ? 1050 : 650);
    }

    return {
        update,
        quality(value: Quality) {
            quality = value;
            resize();
        },
        dispose() {
            disposed = true;
            observer.disconnect();
            if (frame) cancelAnimationFrame(frame);
            sparkles.dispose();
            textures.forEach((texture) => texture.dispose());
            geometries.forEach((item) => item.dispose());
            materials.forEach((material) => material.dispose());
            scene.clear();
            renderer.dispose();
        },
    };
}

export type SudokuScene = ReturnType<typeof createScene>;
