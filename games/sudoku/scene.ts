import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

export type Cell = {
    value: number;
    given: boolean;
    notes: number;
    conflict: boolean;
    incorrect: boolean;
};

export type HitArea = { left: number; top: number; width: number; height: number };
export type Quality = 'standard' | 'low';
export type Focus = { unit: 'row' | 'column' | 'garden'; index: number };
export type SceneStats = { calls: number; triangles: number; textures: number; programs: number; tiles: number };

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
    return units.map((unit) =>
        unit.every((index) => cells[index].value !== 0 && !cells[index].conflict && !cells[index].incorrect),
    );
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

type Tile = {
    group: THREE.Group;
    context: CanvasRenderingContext2D;
    texture: THREE.CanvasTexture;
    x: number;
    z: number;
    base: THREE.Color;
    lift: number;
    from: number;
    target: number;
    changed: number;
    pulse: number;
    paint: string;
};

export function createScene(
    canvas: HTMLCanvasElement,
    onLayout: (areas: HitArea[]) => void,
    options: { reduceMotion?: boolean; onStats?: (stats: SceneStats) => void } = {},
) {
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'low-power' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#dceee7');
    const camera = new THREE.OrthographicCamera(-6, 6, 5, -5, 0.1, 80);
    camera.position.set(0, 17, 11);
    camera.lookAt(0, -0.1, 0);
    const materials = new Set<THREE.Material>();
    const geometries = new Set<THREE.BufferGeometry>();
    const textures = new Set<THREE.Texture>();
    let reduced = options.reduceMotion ?? window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let quality: Quality = 'standard';
    let compact = false;
    let disposed = false;
    let frame = 0;
    let until = 0;
    let celebration = -Infinity;
    let previous: Cell[] = [];
    let previousUnits: boolean[] = [];
    let selected = -1;

    function track<T extends THREE.Material>(material: T) {
        materials.add(material);
        return material;
    }

    function surface(color: string, metalness = 0.05, roughness = 0.38) {
        return track(new THREE.MeshStandardMaterial({ color, metalness, roughness }));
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

    // A procedural studio environment gives gold, jade and porcelain real reflections
    // without an HDRI download or a per-frame pass.
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    const environment = pmrem.fromScene(room, 0.04).texture;
    scene.environment = environment;
    scene.environmentIntensity = 0.62;
    room.dispose();
    pmrem.dispose();
    textures.add(environment);

    const gold = track(
        new THREE.MeshStandardMaterial({
            color: new THREE.Color(1.0, 0.766, 0.336),
            metalness: 1,
            roughness: 0.22,
            envMapIntensity: 1.2,
        }),
    );
    const deepJade = surface('#276e66', 0.18, 0.36);
    const lightJade = surface('#91bda5', 0.12, 0.32);
    const porcelain = surface('#f3e7ca', 0.1, 0.4);
    const tileBody = surface('#ffffff', 0.08, 0.3);
    const tileEdge = surface('#368a7d', 0.25, 0.32);
    const plinthBody = surface('#ffffff', 0.1, 0.34);
    const gemMaterial = track(
        new THREE.MeshStandardMaterial({ color: '#ffffff', metalness: 0.38, roughness: 0.2, flatShading: true }),
    );
    const sparkleMaterial = track(new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false }));
    tileBody.envMapIntensity = 0.5;
    plinthBody.envMapIntensity = 0.45;
    deepJade.envMapIntensity = 0.4;
    lightJade.envMapIntensity = 0.35;
    porcelain.envMapIntensity = 0.3;
    gemMaterial.envMapIntensity = 1.1;

    const ground = mesh(scene, geometry(new THREE.PlaneGeometry(80, 80)), surface('#dceee6', 0, 0.95), 0, -1.26, 0);
    ground.rotation.x = -Math.PI / 2;

    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = shadowCanvas.height = 128;
    const shadowContext = shadowCanvas.getContext('2d');
    if (!shadowContext) throw new Error('Canvas shadows unavailable');
    const gradient = shadowContext.createRadialGradient(64, 64, 20, 64, 64, 64);
    gradient.addColorStop(0, 'rgba(30,75,70,0)');
    gradient.addColorStop(0.54, 'rgba(30,75,70,0.06)');
    gradient.addColorStop(0.74, 'rgba(30,75,70,0.34)');
    gradient.addColorStop(1, 'rgba(30,75,70,0)');
    shadowContext.fillStyle = gradient;
    shadowContext.fillRect(0, 0, 128, 128);
    const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    shadowTexture.colorSpace = THREE.SRGBColorSpace;
    textures.add(shadowTexture);
    const shadowMaterial = track(
        new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, toneMapped: false }),
    );
    const shadow = mesh(scene, geometry(new THREE.PlaneGeometry(14.4, 14.4)), shadowMaterial, 0.18, -1.24, -0.32);
    shadow.rotation.x = -Math.PI / 2;

    mesh(scene, geometry(roundedSlab(10.12, 10.12, 0.38, 0.54, 0.16)), deepJade, 0, -0.93, 0);
    mesh(scene, geometry(roundedSlab(10.02, 10.02, 0.1, 0.5, 0.07)), gold, 0, -0.44, 0);
    mesh(scene, geometry(roundedSlab(9.87, 9.87, 0.18, 0.47, 0.08)), porcelain, 0, -0.31, 0);
    mesh(scene, geometry(roundedSlab(9.66, 9.66, 0.12, 0.32, 0.05)), deepJade, 0, -0.08, 0);

    const plinthGeometry = geometry(roundedSlab(3.02, 3.02, 0.12, 0.19, 0.065));
    const plinthTrimGeometry = geometry(roundedSlab(3.06, 3.06, 0.05, 0.2, 0.045));
    const plinths = new THREE.InstancedMesh(plinthGeometry, plinthBody, 9);
    const trims = new THREE.InstancedMesh(plinthTrimGeometry, gold, 9);
    plinths.frustumCulled = false;
    trims.frustumCulled = false;
    const plinthColor = new THREE.Color();
    const dummy = new THREE.Object3D();
    let garden = 0;
    for (let z = 0; z < 3; z++) {
        for (let x = 0; x < 3; x++, garden++) {
            const px = coordinate(x * 3 + 1);
            const pz = coordinate(z * 3 + 1);
            dummy.position.set(px, 0.06, pz);
            dummy.updateMatrix();
            trims.setMatrixAt(garden, dummy.matrix);
            dummy.position.set(px, 0.14, pz);
            dummy.updateMatrix();
            plinths.setMatrixAt(garden, dummy.matrix);
            plinths.setColorAt(garden, plinthColor.set((x + z) % 2 ? '#91bda5' : '#f3e7ca'));
        }
    }
    trims.instanceMatrix.needsUpdate = true;
    plinths.instanceMatrix.needsUpdate = true;
    plinths.instanceColor!.needsUpdate = true;
    scene.add(trims, plinths);

    const tileShape = geometry(roundedSlab(0.85, 0.85, 0.2, 0.13, 0.055));
    const tileUnder = geometry(roundedSlab(0.87, 0.87, 0.065, 0.14, 0.035));
    const digitPlane = geometry(new THREE.PlaneGeometry(0.79, 0.79));
    const contactPlane = geometry(new THREE.PlaneGeometry(1.06, 1.06));
    contactPlane.rotateX(-Math.PI / 2);
    const contactMaterial = track(
        new THREE.MeshBasicMaterial({
            map: shadowTexture,
            transparent: true,
            opacity: 0.5,
            depthWrite: false,
            toneMapped: false,
        }),
    );
    const underlays = new THREE.InstancedMesh(tileUnder, tileEdge, COUNT);
    const bodies = new THREE.InstancedMesh(tileShape, tileBody, COUNT);
    const contacts = new THREE.InstancedMesh(contactPlane, contactMaterial, COUNT);
    underlays.frustumCulled = false;
    bodies.frustumCulled = false;
    contacts.frustumCulled = false;
    contacts.renderOrder = 1;

    const tiles: Tile[] = Array.from({ length: COUNT }, (_, index) => {
        const x = coordinate(col(index));
        const z = coordinate(row(index));
        const group = new THREE.Group();
        group.position.set(x, 0.33, z);
        scene.add(group);
        const { context, texture } = colorTexture();
        texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
        textures.add(texture);
        const digitMaterial = track(
            new THREE.MeshBasicMaterial({
                map: texture,
                transparent: true,
                depthWrite: false,
                toneMapped: false,
            }),
        );
        const digit = mesh(group, digitPlane, digitMaterial, 0, 0.258, 0);
        digit.rotation.x = -Math.PI / 2;
        const tile: Tile = {
            group,
            context,
            texture,
            x,
            z,
            base: new THREE.Color('#b9d7cb'),
            lift: 0,
            from: 0,
            target: 0,
            changed: 0,
            pulse: -Infinity,
            paint: '',
        };
        bodies.setColorAt(index, tile.base);
        dummy.position.set(x, 0.285, z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        underlays.setMatrixAt(index, dummy.matrix);
        dummy.position.set(x, 0.326, z);
        dummy.updateMatrix();
        contacts.setMatrixAt(index, dummy.matrix);
        return tile;
    });
    underlays.instanceMatrix.needsUpdate = true;
    bodies.instanceColor!.needsUpdate = true;
    contacts.instanceMatrix.needsUpdate = true;
    scene.add(underlays, bodies, contacts);

    const gemGeometry = geometry(new THREE.OctahedronGeometry(0.37, 0));
    const gems = new THREE.InstancedMesh(gemGeometry, gemMaterial, 6);
    gems.frustumCulled = false;
    const gemPlacements = [
        [-5.38, 0.32, -4.75],
        [5.38, 0.45, -3.8],
        [-5.43, 0.2, 3.4],
        [5.45, 0.4, 4.3],
        [-5.23, 0.0, -2.95],
        [5.22, 0.0, 2.7],
    ];
    const gemColors = ['#8be5c7', '#f0cc76', '#b4a1e8'];
    const gemColor = new THREE.Color();
    gemPlacements.forEach(([x, y, z], index) => {
        dummy.position.set(x, y, z);
        dummy.rotation.set(index * 0.23, index * 0.8, 0.12);
        dummy.scale.set(0.7, 1.55, 0.7);
        dummy.updateMatrix();
        gems.setMatrixAt(index, dummy.matrix);
        gems.setColorAt(index, gemColor.set(gemColors[index % 3]));
    });
    gems.instanceMatrix.needsUpdate = true;
    gems.instanceColor!.needsUpdate = true;
    scene.add(gems);

    const ring = mesh(
        scene,
        geometry(new THREE.TorusGeometry(5.55, 0.018, 6, 96)),
        surface('#b6cdb1', 0.4, 0.5),
        0,
        -1.18,
        0,
    );
    ring.rotation.x = -Math.PI / 2;
    const outerRing = mesh(scene, geometry(new THREE.TorusGeometry(5.83, 0.012, 6, 96)), gold, 0, -1.19, 0);
    outerRing.rotation.x = -Math.PI / 2;

    scene.add(new THREE.HemisphereLight('#fff8e9', '#8fbcae', 1.7));
    const sunlight = new THREE.DirectionalLight('#fff5d8', 2.3);
    sunlight.position.set(-7, 13, 7);
    scene.add(sunlight);
    const rim = new THREE.DirectionalLight('#c3ddff', 1.3);
    rim.position.set(7, 9, -9);
    scene.add(rim);

    const sparkleGeometry = geometry(new THREE.OctahedronGeometry(0.1));
    const sparkles = new THREE.InstancedMesh(sparkleGeometry, sparkleMaterial, 96);
    const sparkleColors = ['#e3ab3f', '#58bfa7', '#9a8ce7', '#fff5b8'];
    for (let i = 0; i < sparkles.count; i++) sparkles.setColorAt(i, new THREE.Color(sparkleColors[i % 4]));
    sparkles.visible = false;
    sparkles.frustumCulled = false;
    scene.add(sparkles);

    const scratch = new THREE.Color();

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
            const y = 0.33 + tile.lift + bounce + rise;
            tile.group.position.y = y;
            dummy.position.set(tile.x, y, tile.z);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            bodies.setMatrixAt(index, dummy.matrix);
            const intensity = Math.max(bounce * 1.9, rise * 0.85, index === selected ? 0.045 : 0);
            scratch.copy(tile.base).multiplyScalar(1 + intensity * 2.2);
            bodies.setColorAt(index, scratch);
            dummy.position.set(tile.x, 0.326, tile.z);
            dummy.scale.setScalar(1 - Math.min(0.3, tile.lift * 1.4));
            dummy.updateMatrix();
            contacts.setMatrixAt(index, dummy.matrix);
        }
        bodies.instanceMatrix.needsUpdate = true;
        bodies.instanceColor!.needsUpdate = true;
        contacts.instanceMatrix.needsUpdate = true;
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
            gemPlacements.forEach(([x, y, z], i) => {
                dummy.position.set(x, y, z);
                dummy.rotation.set(i * 0.23, i * 0.8 + elapsed * 0.002, 0.12);
                dummy.scale.set(0.7, 1.55, 0.7);
                dummy.updateMatrix();
                gems.setMatrixAt(i, dummy.matrix);
            });
            gems.instanceMatrix.needsUpdate = true;
        }
        renderer.render(scene, camera);
        options.onStats?.({
            calls: renderer.info.render.calls,
            triangles: renderer.info.render.triangles,
            textures: renderer.info.memory.textures,
            programs: renderer.info.programs?.length ?? 0,
            tiles: tiles.length,
        });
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
        compact = width < 640;
        renderer.setPixelRatio(quality === 'low' ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
        renderer.setSize(width, height, false);
        const aspect = width / height;
        const halfWidth = Math.max(compact ? 5.35 : 6.1, 4.85 * aspect);
        const halfHeight = halfWidth / aspect + (compact ? 0.25 : 0.4);
        camera.left = -halfWidth;
        camera.right = halfWidth;
        camera.top = halfHeight;
        camera.bottom = -halfHeight;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        gems.visible = !compact && quality === 'standard';
        ring.visible = !compact;
        outerRing.visible = !compact;
        contacts.visible = quality === 'standard';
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

    function update(cells: Cell[], selection: number, checked: boolean, finished: boolean, focus?: Focus) {
        const now = performance.now();
        selected = selection;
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
            const bad = cell.conflict;
            const incorrect = checked && cell.incorrect;
            const completeBox = nextUnits[18 + box(index)];
            const focused = focus
                ? focus.unit === 'row'
                    ? row(index) === focus.index
                    : focus.unit === 'column'
                      ? col(index) === focus.index
                      : box(index) === focus.index
                : false;
            const color = bad
                ? '#d66b5b'
                : incorrect
                  ? '#6d9bb2'
                  : active
                    ? '#d9a53a'
                    : focused
                      ? '#e6c57a'
                      : cell.given
                        ? '#ecd193'
                        : completeBox
                          ? '#7bcaa4'
                          : same
                            ? '#75b092'
                            : peer
                              ? '#86b79f'
                              : cell.value
                                ? '#bfe0cc'
                                : '#8fbfa8';
            const ink = bad ? '#5f1714' : incorrect ? '#1d3f50' : cell.given ? '#123f38' : '#075043';
            const key = [cell.value, cell.notes, ink].join(':');
            if (tile.paint !== key) {
                paintDigit(tile.context, cell, ink);
                tile.texture.needsUpdate = true;
                tile.paint = key;
            }
            tile.base.set(color);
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
        motion(value: boolean) {
            reduced = value;
            schedule();
        },
        stats(): SceneStats {
            return {
                calls: renderer.info.render.calls,
                triangles: renderer.info.render.triangles,
                textures: renderer.info.memory.textures,
                programs: renderer.info.programs?.length ?? 0,
                tiles: tiles.length,
            };
        },
        dispose() {
            disposed = true;
            observer.disconnect();
            if (frame) cancelAnimationFrame(frame);
            sparkles.dispose();
            gems.dispose();
            contacts.dispose();
            bodies.dispose();
            underlays.dispose();
            plinths.dispose();
            trims.dispose();
            textures.forEach((texture) => texture.dispose());
            geometries.forEach((item) => item.dispose());
            materials.forEach((material) => material.dispose());
            scene.clear();
            renderer.dispose();
        },
    };
}

export type SudokuScene = ReturnType<typeof createScene>;
