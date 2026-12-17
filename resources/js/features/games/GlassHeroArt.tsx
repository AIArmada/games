import { useId } from 'react';
import licenseText from './glass-optics-license.txt?raw';

const UPSTREAM_SOURCE = '92ca11a5902f4804cac4dda4d287b0f44c18914d';
const PROVENANCE = [
    'Decorative optical artwork adapted from MasterKPG/rust-glass at exact source ' + UPSTREAM_SOURCE + ',',
    'crates/rust-glass/src/gpu/glass.wgsl (quarter-circle bevel and lens displacement) and the CLEAR preset in',
    'crates/rust-glass/src/material.rs. This static SVG is a bounded vector approximation for the known ribbon',
    'scene drawn here only. It does not refract arbitrary page content and is not the native wgpu renderer.',
    '',
    licenseText.trim(),
].join('\n');

const WIDTH = 480;
const HEIGHT = 300;
const SAMPLE_STEP = 4;
const LENS = { cx: 258, cy: 148, rx: 152, ry: 106 };
const OPTIC_SCALE = 1.2;
const INNER_AMOUNT = 24 * OPTIC_SCALE;
const INNER_DEPTH = 18 * OPTIC_SCALE;
const OUTER_AMOUNT = 4 * OPTIC_SCALE;
const OUTER_DEPTH = 4 * OPTIC_SCALE;
const DISPERSION = 0.2;

interface Ribbon {
    color: string;
    width: number;
    baseY: number;
    amp1: number;
    freq1: number;
    phase1: number;
    amp2: number;
    freq2: number;
    phase2: number;
}

const RIBBONS: Ribbon[] = [
    {
        color: '#14b8a6',
        width: 32,
        baseY: 40,
        amp1: 13,
        freq1: 0.0105,
        phase1: 0.4,
        amp2: 5,
        freq2: 0.026,
        phase2: 1.1,
    },
    {
        color: '#5aa9ff',
        width: 26,
        baseY: 74,
        amp1: 16,
        freq1: 0.009,
        phase1: 2.2,
        amp2: 6,
        freq2: 0.023,
        phase2: 0.3,
    },
    {
        color: '#9d8cff',
        width: 30,
        baseY: 108,
        amp1: 12,
        freq1: 0.0115,
        phase1: 4.1,
        amp2: 5,
        freq2: 0.028,
        phase2: 2.4,
    },
    {
        color: '#ff9a7a',
        width: 24,
        baseY: 140,
        amp1: 18,
        freq1: 0.0085,
        phase1: 1.2,
        amp2: 7,
        freq2: 0.021,
        phase2: 4.0,
    },
    {
        color: '#2dd4bf',
        width: 30,
        baseY: 172,
        amp1: 14,
        freq1: 0.0105,
        phase1: 5.3,
        amp2: 6,
        freq2: 0.025,
        phase2: 0.8,
    },
    {
        color: '#7dd3fc',
        width: 24,
        baseY: 204,
        amp1: 16,
        freq1: 0.0095,
        phase1: 3.0,
        amp2: 5,
        freq2: 0.024,
        phase2: 3.1,
    },
    {
        color: '#a5b4fc',
        width: 28,
        baseY: 236,
        amp1: 13,
        freq1: 0.011,
        phase1: 0.9,
        amp2: 6,
        freq2: 0.027,
        phase2: 1.7,
    },
    {
        color: '#f0b429',
        width: 22,
        baseY: 266,
        amp1: 11,
        freq1: 0.01,
        phase1: 2.8,
        amp2: 4,
        freq2: 0.022,
        phase2: 5.0,
    },
];

function bevel(t: number): number {
    const u = 1 - Math.min(1, Math.max(0, t));
    return 1 - Math.sqrt(Math.max(0, 1 - u * u));
}

function displacement(depth: number, hue: number): number {
    const bend = OUTER_AMOUNT * bevel(depth / OUTER_DEPTH) - INNER_AMOUNT * bevel(depth / INNER_DEPTH);
    return bend * (1 + DISPERSION * hue);
}

function lensField(x: number, y: number): { r: number; depth: number; nx: number; ny: number } {
    const ux = x - LENS.cx;
    const uy = y - LENS.cy;
    const r = Math.sqrt((ux / LENS.rx) * (ux / LENS.rx) + (uy / LENS.ry) * (uy / LENS.ry));
    if (r < 1e-6) return { r, depth: LENS.ry, nx: 0, ny: -1 };
    const along = Math.sqrt(ux * ux + uy * uy);
    const depth = (along * Math.max(0, 1 - r)) / r;
    const gx = ux / (LENS.rx * LENS.rx);
    const gy = uy / (LENS.ry * LENS.ry);
    const gl = Math.sqrt(gx * gx + gy * gy);
    if (gl < 1e-9) return { r, depth, nx: 0, ny: -1 };
    return { r, depth, nx: gx / gl, ny: gy / gl };
}

function ribbonY(ribbon: Ribbon, x: number): number {
    return (
        ribbon.baseY +
        ribbon.amp1 * Math.sin(ribbon.freq1 * x + ribbon.phase1) +
        ribbon.amp2 * Math.sin(ribbon.freq2 * x + ribbon.phase2)
    );
}

function point(x: number, y: number): string {
    return Math.round(x) + ' ' + Math.round(y);
}

function backdropPath(ribbon: Ribbon): string {
    const points: string[] = [];
    for (let x = 0; x <= WIDTH; x += SAMPLE_STEP) points.push(point(x, ribbonY(ribbon, x)));
    return 'M' + points.join(' L');
}

function displacedPath(ribbon: Ribbon, hue: number): string {
    const runs: string[] = [];
    let current: string[] = [];
    const flush = () => {
        if (current.length > 1) runs.push('M' + current.join(' L'));
        current = [];
    };
    for (let x = 0; x <= WIDTH; x += SAMPLE_STEP) {
        const qx = x;
        const qy = ribbonY(ribbon, x);
        const field = lensField(qx, qy);
        if (field.r > 1.02) {
            flush();
            continue;
        }
        const shift = displacement(field.depth, hue);
        const px = qx - field.nx * shift;
        const py = qy - field.ny * shift;
        if (lensField(px, py).r >= 0.999) {
            flush();
            continue;
        }
        current.push(point(px, py));
    }
    flush();
    return runs.join(' ');
}

const BACKDROP_PATHS = RIBBONS.map((ribbon) => backdropPath(ribbon));
const DISPLACED_PATHS = RIBBONS.map((ribbon) => ({
    r: displacedPath(ribbon, 1),
    g: displacedPath(ribbon, 0),
    b: displacedPath(ribbon, -1),
}));

function specularArc(scale: number, startDeg: number, endDeg: number): string {
    const points: string[] = [];
    for (let deg = startDeg; deg <= endDeg; deg += 6) {
        const rad = (deg * Math.PI) / 180;
        points.push(point(LENS.cx + LENS.rx * scale * Math.cos(rad), LENS.cy + LENS.ry * scale * Math.sin(rad)));
    }
    return 'M' + points.join(' L');
}

const SPECULAR_ARC = specularArc(0.985, 186, 262);
const SPECULAR_ARC_INNER = specularArc(0.9, 196, 252);

export default function GlassHeroArt() {
    const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
    const clipId = 'glass-hero-' + uid + '-clip';
    const backdropId = 'glass-hero-' + uid + '-backdrop';
    const lensFillId = 'glass-hero-' + uid + '-lens-fill';
    const rimId = 'glass-hero-' + uid + '-rim';

    return (
        <svg
            data-testid="glass-hero-art"
            data-glass-optics="rust-glass-bevel-lens-vector-approximation"
            data-glass-source={UPSTREAM_SOURCE}
            viewBox={'0 0 ' + WIDTH + ' ' + HEIGHT}
            className="block h-auto w-full"
            aria-hidden="true"
            focusable="false"
            style={{ pointerEvents: 'none' }}
        >
            <metadata>{PROVENANCE}</metadata>
            <defs>
                <linearGradient id={backdropId} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#fffdf7" />
                    <stop offset="0.35" stopColor="#e6f5ee" />
                    <stop offset="0.68" stopColor="#e8f0fd" />
                    <stop offset="1" stopColor="#f1ecfb" />
                </linearGradient>
                <linearGradient id={lensFillId} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#ffffff" stopOpacity="0.28" />
                    <stop offset="0.5" stopColor="#d9f7ee" stopOpacity="0.1" />
                    <stop offset="1" stopColor="#cfd9ff" stopOpacity="0.18" />
                </linearGradient>
                <linearGradient id={rimId} x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0" stopColor="#7ff3df" />
                    <stop offset="0.32" stopColor="#ffffff" />
                    <stop offset="0.58" stopColor="#8ec5ff" />
                    <stop offset="0.82" stopColor="#c4b5fd" />
                    <stop offset="1" stopColor="#ffffff" />
                </linearGradient>
                <clipPath id={clipId}>
                    <ellipse cx={LENS.cx} cy={LENS.cy} rx={LENS.rx} ry={LENS.ry} />
                </clipPath>
            </defs>
            <rect x="0" y="0" width={WIDTH} height={HEIGHT} fill={'url(#' + backdropId + ')'} />
            {RIBBONS.map((ribbon, index) => (
                <path
                    key={index}
                    data-glass-backdrop={index}
                    data-displaced="false"
                    d={BACKDROP_PATHS[index]}
                    fill="none"
                    stroke={ribbon.color}
                    strokeWidth={ribbon.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeOpacity="0.88"
                />
            ))}
            <ellipse
                cx={LENS.cx + 10}
                cy={LENS.cy + 16}
                rx={LENS.rx}
                ry={LENS.ry}
                fill="#0b6259"
                opacity="0.14"
            />
            <g clipPath={'url(#' + clipId + ')'} strokeLinecap="round" strokeLinejoin="round">
                <g style={{ mixBlendMode: 'multiply' }}>
                    {RIBBONS.map((ribbon, index) => (
                        <path
                            key={'r' + index}
                            data-glass-displaced="true"
                            data-glass-ribbon={index}
                            data-glass-channel="r"
                            d={DISPLACED_PATHS[index].r}
                            fill="none"
                            stroke="#ff6b57"
                            strokeWidth={ribbon.width}
                            strokeOpacity="0.3"
                        />
                    ))}
                </g>
                <g style={{ mixBlendMode: 'multiply' }}>
                    {RIBBONS.map((ribbon, index) => (
                        <path
                            key={'b' + index}
                            data-glass-displaced="true"
                            data-glass-ribbon={index}
                            data-glass-channel="b"
                            d={DISPLACED_PATHS[index].b}
                            fill="none"
                            stroke="#4f8cff"
                            strokeWidth={ribbon.width}
                            strokeOpacity="0.3"
                        />
                    ))}
                </g>
                {RIBBONS.map((ribbon, index) => (
                    <path
                        key={'g' + index}
                        data-glass-displaced="true"
                        data-glass-ribbon={index}
                        data-glass-channel="g"
                        d={DISPLACED_PATHS[index].g}
                        fill="none"
                        stroke={ribbon.color}
                        strokeWidth={ribbon.width}
                        strokeOpacity="0.92"
                    />
                ))}
                <ellipse cx={LENS.cx} cy={LENS.cy} rx={LENS.rx} ry={LENS.ry} fill={'url(#' + lensFillId + ')'} />
                <ellipse
                    cx={LENS.cx - LENS.rx * 0.34}
                    cy={LENS.cy - LENS.ry * 0.42}
                    rx={LENS.rx * 0.42}
                    ry={LENS.ry * 0.3}
                    fill="#ffffff"
                    opacity="0.16"
                    transform={'rotate(-18 ' + (LENS.cx - LENS.rx * 0.34) + ' ' + (LENS.cy - LENS.ry * 0.42) + ')'}
                />
            </g>
            <ellipse
                data-glass-lens="true"
                cx={LENS.cx}
                cy={LENS.cy}
                rx={LENS.rx}
                ry={LENS.ry}
                fill="none"
                stroke={'url(#' + rimId + ')'}
                strokeWidth="2.5"
                opacity="0.9"
            />
            <path d={SPECULAR_ARC} fill="none" stroke="#ffffff" strokeWidth="6" strokeLinecap="round" opacity="0.5" />
            <path
                d={SPECULAR_ARC_INNER}
                fill="none"
                stroke="#d9f6ff"
                strokeWidth="2.5"
                strokeLinecap="round"
                opacity="0.45"
            />
        </svg>
    );
}
