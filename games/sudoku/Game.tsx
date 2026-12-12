import {
    AlertDialog,
    AlertDialogBackdrop,
    AlertDialogClose,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogTitle,
} from '@ui-sdk/react/alert-dialog';
import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { useGameMenuItems } from '../../resources/js/features/games/gameMenu';
import type { GameMenuItem } from '../../resources/js/features/games/gameMenu';
import { loadRules } from './wasm';
import type { Rules } from './wasm';
import { restore, save, RUSH_SECONDS } from './checkpoint';
import type { GameMode } from './checkpoint';
import { candidates, classifyTechnique, findHint, ignitedCells, techniqueBonus } from './hints';
import type { Hint, TechniqueKind } from './hints';
import { boxOf, colOf, completedUnits, related, rowOf, unitMembers } from './topology';
import type { Cell } from './topology';
import { defaultPreferences, loadPreferences, savePreferences } from './preferences';
import type { Preferences, TimerMode } from './preferences';
import {
    playComplete,
    playConflict,
    playGarden,
    playMove,
    playTick,
    playUnit,
    setMusicIntensity,
    startMusic,
    stopMusic,
    unlockAudio,
} from './sound';
import { defaultSanctuary, loadSanctuary, recordCompletion } from './stats';
import type { Sanctuary } from './stats';

const en = {
    difficulty: 'Puzzle level',
    calm: 'Calm · gentle patterns',
    flow: 'Flow · pattern hunter',
    master: 'Master · deep patterns',
    calmShort: 'Calm',
    flowShort: 'Flow',
    masterShort: 'Master',
    mode: 'Game mode',
    restoreMode: 'Restore — no clock',
    rushMode: 'Dawn Rush — beat the night',
    rush: 'Dawn Rush',
    newPuzzle: 'New puzzle',
    loading: 'Waking the garden…',
    error: 'This device could not start the garden board.',
    retry: 'Try again',
    restored: 'Tiles placed',
    gardens: 'Gardens restored',
    elapsed: 'Time',
    bloom: 'Bloom',
    harmony: 'Harmony',
    cascade: 'Cascade',
    ready: 'ready, one candidate',
    palette: 'Choose a number',
    select: 'Select a tile',
    row: 'Row',
    column: 'Column',
    empty: 'Empty',
    given: 'Given',
    pencil: 'Notes',
    undo: 'Undo',
    erase: 'Erase',
    hint: 'Hint',
    check: 'Check',
    conflict: 'Conflicting number',
    wrong: 'Incorrect number',
    checked: 'Your entries are correct so far.',
    checkWrong: 'Check the highlighted tiles.',
    hintUsed: 'A crystal has been restored.',
    hintNone: 'No simple hint is available. Try another tile or Check.',
    allDone: 'Prism restored!',
    complete: 'All nine gardens are shining.',
    replay: 'Discover another puzzle',
    instructions:
        'Fill every row, column and 3×3 garden with 1–9. Select a tile, then tap a number. Hold a number to see where it can live, then tap or sweep those tiles. Use arrow keys to move, 1–9 to enter, N for notes and Backspace to erase.',
    board: 'Sudoku crystal board',
    noPressure: 'No time limit. Enjoy the puzzle at your own pace.',
    score: 'Numbers remaining',
    saved: 'Progress saved on this device',
    unsaved: 'Progress is not saved in this browser',
    resumed: 'Puzzle resumed',
    savedShort: 'Saved',
    unsavedShort: 'Not saved',
    resumedShort: 'Resumed',
    settings: 'Settings',
    close: 'Close',
    timer: 'Timer',
    timerOff: 'Off',
    timerEnd: 'At the end',
    timerAlways: 'Always',
    reduceMotion: 'Reduce motion',
    sound: 'Sound',
    hintsUsed: 'Hints used',
    rows: 'Rows',
    columns: 'Columns',
    garden: 'Garden',
    gardenDone: 'complete',
    gardenPending: 'not complete',
    hintRow: 'row',
    hintColumn: 'column',
    hintGarden: 'garden',
    hintNaked: 'Only {number} can go here. The other digits are already in this row, column or garden.',
    hintHidden: 'In {unit}, {number} can only go here.',
    hintPlace: 'Place {number}',
    hintCheck: 'Check the highlighted entries first.',
    hintCost: 'Uses 1 hint',
    placed: '{number} placed in row {row}, column {column}.',
    conflictAnnounce: 'Conflict: {number} is already in this row, column or garden.',
    notesAnnounce: 'Notes updated for row {row}, column {column}.',
    erased: 'Tile erased.',
    undone: 'Move undone.',
    paused: 'Paused',
    pause: 'Pause',
    resume: 'Resume',
    confirmTitle: 'Start a new puzzle?',
    confirmBody: 'Your current entries and notes will be replaced.',
    cancel: 'Cancel',
    confirmStart: 'Start new puzzle',
    coachTitle: 'How to play',
    coachBody: 'Pick a tile, then choose a number. Hold a number to reveal its possible homes. Press N for notes.',
    coachDone: 'Got it',
    candidatePad: 'Candidate notes',
    completeAnnounce: 'Puzzle complete.',
    settingsHelp: 'How to play',
    focusHint: 'This unit contains the next deduction.',
    visionHint: 'Hold a number to see its homes',
    visionActive: 'Showing homes for {number}. Tap or sweep the glowing tiles.',
    visionNoHome: '{number} cannot go there.',
    clearVision: 'Clear',
    sparkName: 'Spark',
    beaconName: 'Lantern Beam',
    twinName: 'Twin Petals',
    sweepName: 'Prism Sweep',
    crossfireName: 'Crossfire',
    insightName: 'Insight',
    techSpark: 'Spark! Only one candidate fits here.',
    techBeacon: 'Lantern Beam! {number} can only live in {unit}.',
    techTwin: 'Twin Petals! These two tiles travel together.',
    techSweep: 'Prism Sweep! {number} is confined to this line.',
    techCrossfire: 'Crossfire! Four corners form an X.',
    techInsight: 'Insight placed.',
    cascadeSuffix: ' Cascade ×{n}!',
    gardenBonus: 'Garden restored! +{seconds}s',
    digitDone: 'All {number}s placed',
    nightFalls: 'Night falls…',
    rushOverBody: 'The garden is only partly awake. Finish it calmly — your Harmony is safe.',
    restoreShort: 'Restore',
    unitRowDone: 'Row {number} complete!',
    unitColDone: 'Column {number} complete!',
    unitGardenDone: 'Garden restored!',
    finishCalm: 'Finish calmly',
    sanctuary: 'Sanctuary',
    sanctuaryLine: '{puzzles} puzzles · {gardens} gardens lit',
    techniquesKnown: 'Techniques discovered',
    gardenReading: 'Garden reading',
    longestCascade: 'Longest cascade',
    styleLabel: 'Solving style',
    styleSpark: 'Focused Gardener',
    stylePattern: 'Pattern Hunter',
    styleCascade: 'Cascade Weaver',
} as const;

const ms: { [K in keyof typeof en]: string } = {
    difficulty: 'Tahap teka-teki',
    calm: 'Tenang · corak lembut',
    flow: 'Lancar · pemburu corak',
    master: 'Pakar · corak dalam',
    calmShort: 'Tenang',
    flowShort: 'Lancar',
    masterShort: 'Pakar',
    mode: 'Mod permainan',
    restoreMode: 'Pulihkan — tanpa jam',
    rushMode: 'Dawn Rush — kalahkan malam',
    rush: 'Dawn Rush',
    newPuzzle: 'Teka-teki baharu',
    loading: 'Mengejutkan taman…',
    error: 'Peranti ini tidak dapat memulakan papan taman.',
    retry: 'Cuba lagi',
    restored: 'Jubin diisi',
    gardens: 'Taman dipulihkan',
    elapsed: 'Masa',
    bloom: 'Kembang',
    harmony: 'Harmoni',
    cascade: 'Lata',
    ready: 'sedia, satu calon',
    palette: 'Pilih nombor',
    select: 'Pilih jubin',
    row: 'Baris',
    column: 'Lajur',
    empty: 'Kosong',
    given: 'Diberi',
    pencil: 'Catatan',
    undo: 'Buat asal',
    erase: 'Padam',
    hint: 'Petunjuk',
    check: 'Semak',
    conflict: 'Nombor bertindih',
    wrong: 'Nombor salah',
    checked: 'Semua jawapan anda setakat ini betul.',
    checkWrong: 'Semak jubin yang diserlahkan.',
    hintUsed: 'Satu kristal telah dipulihkan.',
    hintNone: 'Tiada petunjuk mudah. Cuba jubin lain atau Semak.',
    allDone: 'Prisma dipulihkan!',
    complete: 'Kesemua sembilan taman bersinar.',
    replay: 'Terokai teka-teki lain',
    instructions:
        'Isi setiap baris, lajur dan taman 3×3 dengan 1–9. Pilih jubin, kemudian ketik nombor. Tahan nombor untuk melihat rumahnya, kemudian ketik atau sapu jubin tersebut. Gunakan kekunci anak panah, 1–9, N untuk catatan dan Backspace untuk padam.',
    board: 'Papan kristal Sudoku',
    noPressure: 'Tiada had masa. Nikmati permainan mengikut rentak anda.',
    score: 'Nombor berbaki',
    saved: 'Kemajuan disimpan pada peranti ini',
    unsaved: 'Kemajuan tidak disimpan dalam pelayar ini',
    resumed: 'Teka-teki disambung',
    savedShort: 'Disimpan',
    unsavedShort: 'Tidak disimpan',
    resumedShort: 'Disambung',
    settings: 'Tetapan',
    close: 'Tutup',
    timer: 'Pemasa',
    timerOff: 'Mati',
    timerEnd: 'Di akhir',
    timerAlways: 'Sentiasa',
    reduceMotion: 'Kurangkan gerakan',
    sound: 'Bunyi',
    hintsUsed: 'Petunjuk digunakan',
    rows: 'Baris',
    columns: 'Lajur',
    garden: 'Taman',
    gardenDone: 'lengkap',
    gardenPending: 'belum lengkap',
    hintRow: 'baris',
    hintColumn: 'lajur',
    hintGarden: 'taman',
    hintNaked: 'Hanya {number} boleh diletakkan di sini. Digit lain sudah ada dalam baris, lajur atau taman ini.',
    hintHidden: 'Dalam {unit}, {number} hanya boleh diletakkan di sini.',
    hintPlace: 'Letak {number}',
    hintCheck: 'Semak jubin yang diserlahkan dahulu.',
    hintCost: 'Guna 1 petunjuk',
    placed: '{number} diletakkan di baris {row}, lajur {column}.',
    conflictAnnounce: 'Bertindih: {number} sudah ada dalam baris, lajur atau taman ini.',
    notesAnnounce: 'Catatan dikemas kini untuk baris {row}, lajur {column}.',
    erased: 'Jubin dipadam.',
    undone: 'Langkah dibatalkan.',
    paused: 'Dijeda',
    pause: 'Jeda',
    resume: 'Sambung',
    confirmTitle: 'Mulakan teka-teki baharu?',
    confirmBody: 'Entri dan catatan semasa anda akan digantikan.',
    cancel: 'Batal',
    confirmStart: 'Mulakan teka-teki baharu',
    coachTitle: 'Cara bermain',
    coachBody: 'Pilih jubin, kemudian pilih nombor. Tekan N untuk catatan, Backspace untuk padam.',
    coachDone: 'Faham',
    candidatePad: 'Catatan calon',
    completeAnnounce: 'Teka-teki selesai.',
    settingsHelp: 'Cara bermain',
    focusHint: 'Unit ini mengandungi pentolak seterusnya.',
    visionHint: 'Tahan nombor untuk lihat rumahnya',
    visionActive: 'Menunjukkan rumah untuk {number}. Ketik atau sapu jubin bercahaya.',
    visionNoHome: '{number} tidak boleh di situ.',
    clearVision: 'Padam',
    sparkName: 'Spark',
    beaconName: 'Lantern Beam',
    twinName: 'Twin Petals',
    sweepName: 'Prism Sweep',
    crossfireName: 'Crossfire',
    insightName: 'Insight',
    techSpark: 'Spark! Hanya satu calon muat di sini.',
    techBeacon: 'Lantern Beam! {number} hanya boleh di {unit}.',
    techTwin: 'Twin Petals! Dua jubin ini bergerak bersama.',
    techSweep: 'Prism Sweep! {number} terhad pada garisan ini.',
    techCrossfire: 'Crossfire! Empat sudut membentuk X.',
    techInsight: 'Wawasan diletakkan.',
    cascadeSuffix: ' Lata ×{n}!',
    gardenBonus: 'Taman dipulihkan! +{seconds}s',
    digitDone: 'Semua {number} telah diletak',
    nightFalls: 'Malam turun…',
    rushOverBody: 'Taman baru separuh terjaga. Selesaikannya dengan tenang — Harmoni anda selamat.',
    restoreShort: 'Pulihkan',
    unitRowDone: 'Baris {number} selesai!',
    unitColDone: 'Lajur {number} selesai!',
    unitGardenDone: 'Taman dipulihkan!',
    finishCalm: 'Selesaikan dengan tenang',
    sanctuary: 'Tempat lindung',
    sanctuaryLine: '{puzzles} teka-teki · {gardens} taman menyala',
    techniquesKnown: 'Teknik yang ditemui',
    gardenReading: 'Bacaan taman',
    longestCascade: 'Lata terpanjang',
    styleLabel: 'Gaya penyelesaian',
    styleSpark: 'Penyelesai Fokus',
    stylePattern: 'Pemburu Corak',
    styleCascade: 'Penewun Lata',
};

const translations: Record<Locale, { [K in keyof typeof en]: string }> = { en, ms };

type Board = { cells: Cell[]; filled: number; hints: number; canUndo: boolean; finished: boolean };
type Status = 'loading' | 'playing' | 'error';
type PendingReset = { level: number; mode: GameMode };
type TechniqueCounts = Partial<Record<TechniqueKind, number>>;

const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
const CASCADE_WINDOW_RESTORE = 20000;
const CASCADE_WINDOW_RUSH = 7000;
const GARDEN_BONUS_SECONDS = 15;

const GARDEN_TINTS: Array<[string, string]> = [
    ['#1d4e5f', '#2a7d8c'],
    ['#1f5c4d', '#2f8c6e'],
    ['#274b73', '#35689b'],
    ['#4d5c2a', '#7d8c3f'],
    ['#5c3a5e', '#8c5a8c'],
    ['#6e4a2f', '#a5713f'],
    ['#1f6e6e', '#2fa39b'],
    ['#5e2f45', '#96456b'],
    ['#3a4a7d', '#5568a8'],
];

const FLIES = [
    [8, 22],
    [16, 48],
    [24, 14],
    [33, 62],
    [42, 30],
    [51, 55],
    [59, 18],
    [67, 44],
    [74, 28],
    [82, 52],
    [90, 20],
    [45, 74],
    [12, 68],
    [88, 70],
] as const;

function read(rules: Rules): Board {
    return {
        cells: Array.from({ length: 81 }, (_, index) => ({
            value: rules.value(index),
            given: Boolean(rules.given(index)),
            notes: rules.notes(index),
            conflict: Boolean(rules.conflict(index)),
            incorrect: Boolean(rules.incorrect(index)),
        })),
        filled: rules.filled(),
        hints: rules.hints(),
        canUndo: Boolean(rules.canUndo()),
        finished: Boolean(rules.finished()),
    };
}

function newSeed() {
    return crypto.getRandomValues(new Uint32Array(1))[0];
}

function duration(seconds: number) {
    return (
        Math.floor(seconds / 60)
            .toString()
            .padStart(2, '0') +
        ':' +
        (seconds % 60).toString().padStart(2, '0')
    );
}

function format(template: string, values: Record<string, string | number>) {
    return template.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ''));
}

function digits(notes: number) {
    return numbers.filter((number) => notes & (1 << (number - 1)));
}

function mix(a: string, b: string, t: number) {
    const parse = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const va = parse(a);
    const vb = parse(b);
    const mixed = va.map((v, i) => Math.round(v + (vb[i] - v) * t));
    return '#' + mixed.map((v) => v.toString(16).padStart(2, '0')).join('');
}

function skyAt(progress: number) {
    const stops: Array<[string, string, string]> = [
        ['#0b1938', '#1b3a5c', '#2c5f6d'],
        ['#27536f', '#3f8a8b', '#d9b26a'],
        ['#7fb6c9', '#a8c8a3', '#ffd9a0'],
    ];
    const p = Math.min(1, Math.max(0, progress));
    const segment = p < 0.5 ? 0 : 1;
    const t = segment === 0 ? p * 2 : (p - 0.5) * 2;
    const [top, mid, bottom] = stops[segment].map((color, i) => mix(color, stops[segment + 1][i], t));
    return `linear-gradient(180deg, ${top} 0%, ${mid} 52%, ${bottom} 100%)`;
}

const SCENE_CSS = `
@keyframes sg-pop { 0% { transform: scale(.4); opacity: .2; } 60% { transform: scale(1.18); } 100% { transform: scale(1); opacity: 1; } }
@keyframes sg-ignite { 0%,100% { box-shadow: 0 0 0 2px rgba(251,191,36,.95), 0 0 14px 2px rgba(251,191,36,.55); } 50% { box-shadow: 0 0 0 2px rgba(251,191,36,.65), 0 0 6px 1px rgba(251,191,36,.3); } }
@keyframes sg-float { 0%,100% { transform: translate3d(0,0,0); opacity: .15; } 50% { transform: translate3d(6px,-10px,0); opacity: .95; } }
@keyframes sg-bloom { 0% { transform: scale(.92); } 55% { transform: scale(1.04); } 100% { transform: scale(1); } }
@keyframes sg-shimmer { 0% { background-position: 0 0; } 100% { background-position: 220px 0; } }
@keyframes sg-unitwave { 0% { transform: scale(1); filter: brightness(1); } 40% { transform: scale(1.16) translateY(-4px); filter: brightness(1.9); } 100% { transform: scale(1); filter: brightness(1); } }
@keyframes sg-banner { 0% { opacity: 0; transform: scale(.55) translateY(14px); } 16% { opacity: 1; transform: scale(1.1); } 28% { transform: scale(1); } 78% { opacity: 1; } 100% { opacity: 0; transform: scale(1.02) translateY(-10px); } }
@keyframes sg-burst { 0% { transform: translate(-50%,-50%) scale(1); opacity: 1; } 100% { transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(.15); opacity: 0; } }
@keyframes sg-ring { 0% { opacity: .95; transform: scale(.65); } 100% { opacity: 0; transform: scale(1.4); } }
@keyframes sg-cascadebar { from { width: 100%; } to { width: 0%; } }
@keyframes sg-heartbeat { 0%,100% { transform: scale(1); } 12% { transform: scale(1.08); } 24% { transform: scale(1); } 36% { transform: scale(1.05); } }
@keyframes sg-lantern { 0%,100% { filter: drop-shadow(0 0 3px rgba(251,191,36,.35)); } 50% { filter: drop-shadow(0 0 9px rgba(251,191,36,.8)); } }
[data-sg-reduced="true"] *, [data-sg-reduced="true"] *::before, [data-sg-reduced="true"] *::after {
  animation-duration: .01ms !important; animation-iteration-count: 1 !important; transition-duration: .01ms !important;
}
`;

function Clock({
    running,
    offset,
    resetKey,
    onElapsed,
    visible,
}: {
    running: boolean;
    offset: number;
    resetKey: number;
    onElapsed: (seconds: number) => void;
    visible: boolean;
}) {
    const [value, setValue] = useState(offset);
    useEffect(() => {
        setValue(offset);
    }, [offset, resetKey]);
    useEffect(() => {
        if (!running) return;
        const id = window.setInterval(() => setValue((current) => current + 1), 1000);
        return () => window.clearInterval(id);
    }, [running, resetKey]);
    useEffect(() => {
        onElapsed(value);
    }, [value, onElapsed]);
    return <>{visible ? duration(value) : '—'}</>;
}

function CandidatePad({
    notes,
    onToggle,
    copy,
}: {
    notes: number;
    onToggle: (value: number) => void;
    copy: (typeof translations)[Locale];
}) {
    return (
        <div className="grid grid-cols-3 gap-1" aria-label={copy.candidatePad}>
            {numbers.map((number) => {
                const active = Boolean(notes & (1 << (number - 1)));
                return (
                    <button
                        key={number}
                        type="button"
                        aria-pressed={active}
                        aria-label={copy.pencil + ' ' + number}
                        onClick={() => onToggle(number)}
                        className={
                            'grid min-h-11 place-items-center rounded-lg border text-sm font-black transition focus-visible:outline-3 focus-visible:outline-amber-300 ' +
                            (active
                                ? 'border-amber-300 bg-amber-400/25 text-amber-100'
                                : 'border-white/15 bg-white/5 text-teal-100 hover:bg-white/10')
                        }
                    >
                        {number}
                    </button>
                );
            })}
        </div>
    );
}

function Lantern({ lit }: { lit: boolean }) {
    return (
        <svg
            viewBox="0 0 24 34"
            aria-hidden="true"
            className={'h-5 w-4 sm:h-9 sm:w-6 ' + (lit ? 'sg-lantern-lit' : 'opacity-45')}
        >
            <line x1="12" y1="0" x2="12" y2="6" stroke="#d9b26a" strokeWidth="1.6" />
            <rect x="7" y="6" width="10" height="3" rx="1" fill="#d9b26a" />
            <ellipse cx="12" cy="18" rx="8" ry="10" fill={lit ? '#fbbf24' : '#475569'} />
            <ellipse cx="12" cy="18" rx="4.5" ry="6.5" fill={lit ? '#fde68a' : '#64748b'} />
            <rect x="8" y="28" width="8" height="2.5" rx="1" fill="#d9b26a" />
            <line x1="12" y1="30.5" x2="12" y2="34" stroke="#d9b26a" strokeWidth="1.4" />
        </svg>
    );
}

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const buttons = useRef<(HTMLButtonElement | null)[]>([]);
    const engine = useRef<{ rules: Rules; seed: number } | null>(null);
    const seconds = useRef(0);
    const stats = useRef<HTMLOutputElement>(null);
    const replay = useRef<HTMLButtonElement>(null);
    const resume = useRef<HTMLButtonElement>(null);
    const finishedRecorded = useRef(false);
    const saveLatest = useRef<() => void>(() => {});
    const lastCascadeAt = useRef(0);
    const techniqueTimer = useRef<number | undefined>(undefined);
    const celebrationTimer = useRef<number | undefined>(undefined);
    const prunedTimer = useRef<number | undefined>(undefined);
    const holdTimer = useRef<number | undefined>(undefined);
    const holdFired = useRef(false);

    const [board, setBoard] = useState<Board | null>(null);
    const [selected, setSelected] = useState(-1);
    const [notesMode, setNotesMode] = useState(false);
    const [checked, setChecked] = useState(false);
    const [notice, setNotice] = useState('');
    const [hint, setHint] = useState<Hint | null>(null);
    const [difficulty, setDifficulty] = useState(0);
    const [status, setStatus] = useState<Status>('loading');
    const [attempt, setAttempt] = useState(0);
    const [saved, setSaved] = useState<boolean | null>(null);
    const [resumed, setResumed] = useState(false);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [confirmReset, setConfirmReset] = useState<PendingReset | null>(null);
    const [paused, setPaused] = useState(false);
    const [coach, setCoach] = useState(false);
    const [summary, setSummary] = useState(false);
    const [preferences, setPreferences] = useState<Preferences>(() => defaultPreferences());
    const [clockKey, setClockKey] = useState(0);
    const [clockOffset, setClockOffset] = useState(0);
    const [mode, setMode] = useState<GameMode>('restore');
    const [rushLeft, setRushLeft] = useState(RUSH_SECONDS);
    const [rushEnded, setRushEnded] = useState(false);
    const [score, setScore] = useState(0);
    const [cascade, setCascade] = useState(0);
    const [bestCascade, setBestCascade] = useState(0);
    const [lastPlaced, setLastPlaced] = useState<{ index: number; seq: number } | null>(null);
    const [lastTechnique, setLastTechnique] = useState<{ kind: TechniqueKind; cells: number[] } | null>(null);
    const [celebration, setCelebration] = useState<{
        kind: 'row' | 'column' | 'garden';
        index: number;
        cells: number[];
        seq: number;
    } | null>(null);
    const [cascadeSeq, setCascadeSeq] = useState(0);
    const [prunedCells, setPrunedCells] = useState<number[]>([]);
    const [visionDigit, setVisionDigit] = useState<number | null>(null);
    const [puzzleTechniques, setPuzzleTechniques] = useState<TechniqueCounts>({});
    const [sanctuary, setSanctuary] = useState<Sanctuary>(() => defaultSanctuary());

    const finished = board?.finished ?? false;
    const completed = useMemo(() => (board ? completedUnits(board.cells) : []), [board]);
    const unitsDone = completed.filter(Boolean).length;
    const gardensDone = completed.slice(18).filter(Boolean).length;
    const rowsDone = completed.slice(0, 9).filter(Boolean).length;
    const colsDone = completed.slice(9, 18).filter(Boolean).length;
    const bloomProgress = completed.length ? unitsDone / 27 : 0;
    const ignited = useMemo(() => (board ? ignitedCells(board.cells) : []), [board]);
    const hasProgress = Boolean(
        board && !finished && board.cells.some((cell) => !cell.given && (cell.value || cell.notes)),
    );
    const chosen = board && selected >= 0 ? board.cells[selected] : null;
    const inputBlocked = paused || rushEnded;
    const editable = status === 'playing' && Boolean(chosen && !chosen.given) && !finished && !inputBlocked;
    const notePad = editable && notesMode;
    const active = status === 'playing' && !finished && !inputBlocked;
    const running = status === 'playing' && !finished && !paused && !rushEnded;
    const difficultyLabel = [copy.calm, copy.flow, copy.master][difficulty];
    const unitLabel = hint
        ? (hint.unit === 'row' ? copy.hintRow : hint.unit === 'column' ? copy.hintColumn : copy.hintGarden) +
          ' ' +
          (hint.unitIndex + 1)
        : '';
    const hintText = hint
        ? format(hint.kind === 'naked' ? copy.hintNaked : copy.hintHidden, { number: hint.value, unit: unitLabel })
        : '';
    const hintCells = useMemo(
        () => (hint ? new Set(unitMembers(hint.unit, hint.unitIndex)) : new Set<number>()),
        [hint],
    );
    const techniqueCells = useMemo(() => new Set(lastTechnique?.cells ?? []), [lastTechnique]);
    const celebrationOrder = useMemo(
        () => new Map((celebration?.cells ?? []).map((cellIndex, order) => [cellIndex, order])),
        [celebration],
    );
    const visionHomes = useMemo(() => {
        if (!board || !visionDigit) return new Set<number>();
        const homes = new Set<number>();
        board.cells.forEach((cell, index) => {
            if (!cell.value && candidates(board.cells, index).includes(visionDigit)) homes.add(index);
        });
        return homes;
    }, [board, visionDigit]);
    const count = (value: number) => board?.cells.filter((cell) => cell.value === value).length ?? 0;
    const techniqueNames: Record<TechniqueKind, string> = {
        spark: copy.sparkName,
        beacon: copy.beaconName,
        twin: copy.twinName,
        sweep: copy.sweepName,
        crossfire: copy.crossfireName,
        insight: copy.insightName,
    };
    const solvingStyle =
        bestCascade >= 5
            ? copy.styleCascade
            : Object.entries(puzzleTechniques).filter(([kind]) => kind !== 'insight').length >= 3
              ? copy.stylePattern
              : copy.styleSpark;

    const menuItems = useMemo<GameMenuItem[]>(
        () => [
            {
                id: 'settings',
                label: copy.settings,
                icon: 'settings',
                onSelect: () => setSettingsOpen(true),
            },
            {
                id: 'pause',
                label: paused ? copy.resume : copy.pause,
                icon: paused ? 'resume' : 'pause',
                disabled: !paused && !running,
                onSelect: () => (paused ? setPaused(false) : setPaused(true)),
            },
            {
                id: 'newPuzzle',
                label: copy.newPuzzle,
                icon: 'restart',
                disabled: status !== 'playing' || finished,
                onSelect: () => requestReset(difficulty, mode),
            },
        ],
        [paused, finished, status, running, difficulty, mode, copy, hasProgress],
    );
    useGameMenuItems(menuItems);

    const updatePreferences = useCallback((patch: Partial<Preferences>) => {
        setPreferences((current) => {
            const next = { ...current, ...patch };
            savePreferences(next);
            return next;
        });
    }, []);

    const onElapsed = useCallback((value: number) => {
        seconds.current = value;
    }, []);

    useEffect(() => {
        let cancelled = false;
        const prefs = loadPreferences();
        setPreferences(prefs);
        setSanctuary(loadSanctuary());
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                const checkpoint = restore(rules);
                const seed = checkpoint?.seed ?? newSeed();
                if (!checkpoint) rules.reset(seed, 0);
                engine.current = { rules, seed };
                const initial = read(rules);
                seconds.current = checkpoint?.seconds ?? 0;
                finishedRecorded.current = Boolean(checkpoint?.finished);
                setBoard(initial);
                setSelected(checkpoint?.selected ?? initial.cells.findIndex((cell) => !cell.given));
                setDifficulty(checkpoint?.difficulty ?? 0);
                setClockOffset(seconds.current);
                setClockKey((value) => value + 1);
                setNotesMode(checkpoint?.pencil ?? false);
                setResumed(Boolean(checkpoint));
                setSummary(Boolean(checkpoint?.finished));
                setMode(checkpoint?.mode ?? 'restore');
                setRushLeft(checkpoint?.rushLeft ?? RUSH_SECONDS);
                setScore(checkpoint?.score ?? 0);
                setBestCascade(checkpoint?.bestCascade ?? 0);
                setCascade(0);
                const freshCoach = !checkpoint && !prefs.coachSeen;
                setCoach(freshCoach);
                if (freshCoach) setNotice(copy.coachBody);
                setStatus('playing');
            })
            .catch(() => {
                if (!cancelled) setStatus('error');
            });
        return () => {
            cancelled = true;
            engine.current = null;
        };
    }, [attempt]);

    useEffect(() => {
        if (!finished) {
            if (summary) setSummary(false);
            return;
        }
        if (summary) return;
        const id = window.setTimeout(() => setSummary(true), preferences.reduceMotion ? 0 : 1400);
        return () => window.clearTimeout(id);
    }, [finished, preferences.reduceMotion, summary]);

    useEffect(() => {
        if (!finished || finishedRecorded.current || !board) return;
        finishedRecorded.current = true;
        playComplete(preferences.sound);
        const techniques = Object.keys(puzzleTechniques).filter((kind) => kind !== 'insight');
        setSanctuary((current) =>
            recordCompletion(current, {
                score,
                bestCascade,
                techniques,
                gardensRestored: gardensDone,
            }),
        );
    }, [finished, board, puzzleTechniques, score, bestCascade, gardensDone, preferences.sound]);

    useEffect(() => {
        if (!summary) return;
        const id = window.requestAnimationFrame(() => replay.current?.focus({ preventScroll: true }));
        return () => window.cancelAnimationFrame(id);
    }, [summary]);

    useEffect(() => {
        const onVisibility = () => {
            if (document.hidden && status === 'playing' && !finished) setPaused(true);
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => document.removeEventListener('visibilitychange', onVisibility);
    }, [status, finished]);

    useEffect(() => {
        if (!paused) return;
        const id = window.requestAnimationFrame(() => resume.current?.focus({ preventScroll: true }));
        return () => window.cancelAnimationFrame(id);
    }, [paused]);

    useEffect(() => {
        if (mode !== 'rush' || status !== 'playing' || paused || finished || rushEnded) return;
        const id = window.setInterval(() => setRushLeft((value) => Math.max(0, value - 1)), 1000);
        return () => window.clearInterval(id);
    }, [mode, status, paused, finished, rushEnded]);

    useEffect(() => {
        if (mode === 'rush' && rushLeft === 0 && !finished && status === 'playing' && !rushEnded) {
            setRushEnded(true);
            setCascade(0);
            setNotice(copy.nightFalls);
        }
    }, [mode, rushLeft, finished, status, rushEnded, copy.nightFalls]);

    useEffect(() => {
        if (!preferences.sound) stopMusic();
    }, [preferences.sound]);

    useEffect(() => {
        setMusicIntensity(bloomProgress, mode === 'rush');
    }, [bloomProgress, mode]);

    useEffect(() => {
        if (mode === 'rush' && rushLeft <= 5 && rushLeft > 0) playTick(preferences.sound);
    }, [mode, rushLeft, preferences.sound]);

    const saveNow = useCallback(() => {
        if (!board || status !== 'playing') return;
        const result = save({
            seed: engine.current?.seed ?? 0,
            difficulty,
            hints: board.hints,
            seconds: seconds.current,
            selected,
            pencil: notesMode,
            finished: board.finished,
            mode,
            rushLeft,
            score,
            bestCascade,
            cells: board.cells.map((cell) => [cell.value, cell.notes]),
        });
        setSaved(result);
    }, [board, difficulty, notesMode, selected, status, mode, rushLeft, score, bestCascade]);

    useEffect(() => {
        saveLatest.current = saveNow;
    }, [saveNow]);

    useEffect(() => {
        if (!board || status !== 'playing') return;
        const id = window.setTimeout(() => saveLatest.current(), 250);
        return () => window.clearTimeout(id);
    }, [board, difficulty, selected, notesMode, status, mode, rushLeft, score, bestCascade]);

    useEffect(() => {
        if (status !== 'playing' || !board) return;
        const id = window.setInterval(() => saveLatest.current(), 5000);
        return () => window.clearInterval(id);
    }, [status, board]);

    useEffect(() => {
        const onHide = () => {
            if (document.hidden) saveLatest.current();
        };
        window.addEventListener('pagehide', onHide);
        document.addEventListener('visibilitychange', onHide);
        return () => {
            window.removeEventListener('pagehide', onHide);
            document.removeEventListener('pagehide', onHide);
        };
    }, []);

    useEffect(
        () => () => {
            window.clearTimeout(techniqueTimer.current);
            window.clearTimeout(prunedTimer.current);
            window.clearTimeout(holdTimer.current);
        },
        [],
    );

    function focusCell(index: number) {
        if (index < 0) return;
        buttons.current[index]?.focus({ preventScroll: true });
    }

    function select(index: number, focus = false) {
        setSelected(index);
        if (hint && hint.index !== index) setHint(null);
        if (focus) focusCell(index);
    }

    function reset(level: number, nextMode: GameMode) {
        const current = engine.current;
        if (!current) return;
        current.seed = newSeed();
        current.rules.reset(current.seed, level);
        finishedRecorded.current = false;
        window.clearTimeout(techniqueTimer.current);
        window.clearTimeout(prunedTimer.current);
        setResumed(false);
        setSummary(false);
        setSettingsOpen(false);
        setConfirmReset(null);
        setPaused(false);
        setHint(null);
        setCoach(false);
        setChecked(false);
        setNotice('');
        setMode(nextMode);
        setRushLeft(RUSH_SECONDS);
        setRushEnded(false);
        setScore(0);
        setCascade(0);
        setBestCascade(0);
        lastCascadeAt.current = 0;
        setLastPlaced(null);
        setLastTechnique(null);
        setCelebration(null);
        window.clearTimeout(celebrationTimer.current);
        setPrunedCells([]);
        setVisionDigit(null);
        setPuzzleTechniques({});
        const next = read(current.rules);
        setBoard(next);
        const first = next.cells.findIndex((cell) => !cell.given);
        setSelected(first);
        setDifficulty(level);
        seconds.current = 0;
        setClockOffset(0);
        setClockKey((value) => value + 1);
        setNotesMode(false);
        focusCell(first);
    }

    function requestReset(level: number, nextMode: GameMode) {
        if (hasProgress) {
            setConfirmReset({ level, mode: nextMode });
            setSettingsOpen(false);
            return;
        }
        reset(level, nextMode);
    }

    function changed(rules: Rules) {
        setChecked(false);
        setResumed(false);
        const next = read(rules);
        setBoard(next);
        return next;
    }

    function announceMove(next: Board, index: number, value: number, isNote: boolean) {
        if (next.finished) {
            setNotice(copy.completeAnnounce);
            setHint(null);
        } else if (next.cells[index].conflict) {
            setNotice(format(copy.conflictAnnounce, { number: value }));
        } else if (isNote) {
            setNotice(format(copy.notesAnnounce, { row: rowOf(index) + 1, column: colOf(index) + 1 }));
        } else {
            setNotice(format(copy.placed, { number: value, row: rowOf(index) + 1, column: colOf(index) + 1 }));
        }
    }

    function techniqueText(kind: TechniqueKind, digit: number, cells: number[]): string {
        if (kind === 'spark') return copy.techSpark;
        if (kind === 'twin') return copy.techTwin;
        if (kind === 'sweep') return format(copy.techSweep, { number: digit });
        if (kind === 'crossfire') return copy.techCrossfire;
        if (kind === 'beacon') {
            const rows = new Set(cells.map(rowOf));
            const cols = new Set(cells.map(colOf));
            const boxes = new Set(cells.map(boxOf));
            const unit =
                boxes.size === 1 && cells.length > 3
                    ? copy.hintGarden + ' ' + (cells.map(boxOf)[0] + 1)
                    : rows.size === 1
                      ? copy.hintRow + ' ' + ([...rows][0] + 1)
                      : cols.size === 1
                        ? copy.hintColumn + ' ' + ([...cols][0] + 1)
                        : copy.hintGarden;
            return format(copy.techBeacon, { number: digit, unit });
        }
        return copy.techInsight;
    }

    function celebrateNewUnits(beforeCells: Cell[], nextCells: Cell[]) {
        const beforeUnits = completedUnits(beforeCells);
        const afterUnits = completedUnits(nextCells);
        const newly = afterUnits.flatMap((done, i) => (done && !beforeUnits[i] ? [i] : []));
        if (!newly.length) return;
        const gardenAt = newly.find((i) => i >= 18);
        const chosen = gardenAt ?? newly[newly.length - 1];
        const kind = chosen >= 18 ? 'garden' : chosen >= 9 ? 'column' : 'row';
        const unitIndex = chosen >= 18 ? chosen - 18 : chosen >= 9 ? chosen - 9 : chosen;
        setCelebration({ kind, index: unitIndex, cells: unitMembers(kind, unitIndex), seq: Date.now() });
        window.clearTimeout(celebrationTimer.current);
        celebrationTimer.current = window.setTimeout(() => setCelebration(null), 1650);
        playUnit(kind === 'garden' || newly.length >= 2, preferences.sound);
    }

    function switchMode(nextMode: GameMode) {
        if (nextMode === mode || status !== 'playing') return;
        requestReset(difficulty, nextMode);
    }

    function dismissCoach() {
        if (coach) {
            setCoach(false);
            updatePreferences({ coachSeen: true });
        }
    }

    function enterAt(index: number, value: number) {
        const rules = engine.current?.rules;
        if (!rules || status !== 'playing' || inputBlocked || index < 0 || finished || !board) return;
        startMusic(preferences.sound);
        if (notesMode) {
            if (rules.pencil(index, value)) {
                dismissCoach();
                const next = changed(rules);
                announceMove(next, index, value, true);
            }
            focusCell(index);
            return;
        }
        const before = board;
        const wasIgnited = before.cells[index].value === 0 && candidates(before.cells, index).length === 1;
        const technique = classifyTechnique(before.cells, index, value);
        const techniqueKind = before.cells[index].value === 0 ? technique.kind : 'insight';
        const digitBefore = count(value);
        if (!rules.place(index, value)) {
            focusCell(index);
            return;
        }
        dismissCoach();
        const next = changed(rules);
        celebrateNewUnits(before.cells, next.cells);
        setLastPlaced({ index, seq: Date.now() });
        const pruned = before.cells.flatMap((cell, other) =>
            other !== index &&
            related(index, other) &&
            cell.notes & (1 << (value - 1)) &&
            !(next.cells[other].notes & (1 << (value - 1)))
                ? [other]
                : [],
        );
        if (pruned.length) {
            setPrunedCells(pruned);
            window.clearTimeout(prunedTimer.current);
            prunedTimer.current = window.setTimeout(() => setPrunedCells([]), 900);
        }
        const conflict = next.cells[index].conflict;
        if (!conflict && value > 0) {
            const now = performance.now();
            const windowMs = mode === 'rush' ? CASCADE_WINDOW_RUSH : CASCADE_WINDOW_RESTORE;
            const nextCascade = wasIgnited
                ? now - lastCascadeAt.current <= windowMs && cascade > 0
                    ? cascade + 1
                    : 1
                : 0;
            if (wasIgnited) lastCascadeAt.current = now;
            if (wasIgnited) setCascadeSeq((seq) => seq + 1);
            setCascade(nextCascade);
            if (nextCascade > bestCascade) setBestCascade(nextCascade);
            const unitsBefore = completedUnits(before.cells).filter(Boolean).length;
            const unitsAfter = completedUnits(next.cells).filter(Boolean).length;
            const gardensBefore = completedUnits(before.cells).slice(18).filter(Boolean).length;
            const gardensAfter = completedUnits(next.cells).slice(18).filter(Boolean).length;
            const gained =
                10 +
                techniqueBonus(technique.kind) +
                (nextCascade >= 2 ? 10 * nextCascade : 0) +
                Math.max(0, unitsAfter - unitsBefore) * 50 +
                Math.max(0, gardensAfter - gardensBefore) * 100 +
                (digitBefore === 8 ? 25 : 0);
            setScore((current) => current + gained);
            setPuzzleTechniques((current) => ({
                ...current,
                [techniqueKind]: (current[techniqueKind] ?? 0) + 1,
            }));
            playMove(value, Math.max(1, nextCascade), preferences.sound);
            if (gardensAfter > gardensBefore) {
                playGarden(preferences.sound);
                if (mode === 'rush' && !next.finished) {
                    setRushLeft((current) =>
                        Math.min(RUSH_SECONDS, current + GARDEN_BONUS_SECONDS * (gardensAfter - gardensBefore)),
                    );
                }
            }
            if (technique.kind !== 'insight') {
                setLastTechnique(technique);
                window.clearTimeout(techniqueTimer.current);
                techniqueTimer.current = window.setTimeout(() => setLastTechnique(null), 2400);
                let text = techniqueText(technique.kind, value, technique.cells);
                if (nextCascade >= 2) text += format(copy.cascadeSuffix, { n: nextCascade });
                setNotice(text);
            } else if (gardensAfter > gardensBefore && mode === 'rush' && !next.finished) {
                setNotice(format(copy.gardenBonus, { seconds: GARDEN_BONUS_SECONDS * (gardensAfter - gardensBefore) }));
            } else if (digitBefore === 8) {
                setNotice(format(copy.digitDone, { number: value }));
            } else {
                announceMove(next, index, value, false);
            }
            if (next.finished) setLastTechnique(null);
        } else {
            setCascade(0);
            if (value > 0) playConflict(preferences.sound);
            announceMove(next, index, value, false);
        }
        focusCell(index);
    }

    function enter(value: number) {
        enterAt(selected, value);
    }

    function tryVisionPlace(index: number) {
        if (!visionDigit || !board) return;
        const cell = board.cells[index];
        if (cell.given || cell.value) return;
        if (!candidates(board.cells, index).includes(visionDigit)) {
            setNotice(format(copy.visionNoHome, { number: visionDigit }));
            return;
        }
        setSelected(index);
        enterAt(index, visionDigit);
    }

    function cellActivated(index: number) {
        if (visionDigit && !notesMode) {
            tryVisionPlace(index);
            return;
        }
        select(index);
    }

    function cellSwept(index: number, event: PointerEvent<HTMLButtonElement>) {
        if (!visionDigit || notesMode || event.buttons !== 1) return;
        tryVisionPlace(index);
    }

    function erase() {
        const rules = engine.current?.rules;
        if (rules && selected >= 0 && rules.place(selected, 0)) {
            changed(rules);
            setCascade(0);
            setNotice(copy.erased);
        }
        focusCell(selected);
    }

    function undo() {
        const rules = engine.current?.rules;
        const index = rules?.undo() ?? 0;
        if (rules && index > 0) {
            changed(rules);
            setCascade(0);
            setLastTechnique(null);
            setNotice(copy.undone);
            select(index - 1, true);
        }
    }

    function placeHint(target: Hint) {
        const rules = engine.current?.rules;
        if (!rules || !board) return;
        const beforeCells = board.cells;
        if (rules.hint(target.index)) {
            const next = changed(rules);
            celebrateNewUnits(beforeCells, next.cells);
            setHint(null);
            setCascade(0);
            setNotice(copy.hintUsed);
            setSelected(target.index);
            focusCell(target.index);
        } else {
            setHint(null);
            setNotice(copy.hintNone);
        }
    }

    function unitLabelFor(found: Hint) {
        return (
            (found.unit === 'row' ? copy.hintRow : found.unit === 'column' ? copy.hintColumn : copy.hintGarden) +
            ' ' +
            (found.unitIndex + 1)
        );
    }

    function hintAction() {
        const rules = engine.current?.rules;
        if (!rules || !board || status !== 'playing' || inputBlocked || finished) return;
        if (hint) {
            placeHint(hint);
            return;
        }
        const found = findHint(board.cells, selected);
        if (found === 'conflict' || found === 'wrong') {
            setNotice(copy.hintCheck);
            return;
        }
        if (!found) {
            setNotice(copy.hintNone);
            return;
        }
        setHint(found);
        setSelected(found.index);
        setNotice(
            format(found.kind === 'naked' ? copy.hintNaked : copy.hintHidden, {
                number: found.value,
                unit: unitLabelFor(found),
            }),
        );
    }

    function check() {
        setChecked(true);
        const wrong = Boolean(board?.cells.some((cell) => cell.incorrect));
        setNotice(wrong ? copy.checkWrong : copy.checked);
    }

    function toggleNote(value: number) {
        const rules = engine.current?.rules;
        if (!rules || !editable) return;
        if (rules.pencil(selected, value)) {
            const next = changed(rules);
            announceMove(next, selected, value, true);
        }
        focusCell(selected);
    }

    function toggleVision(digit: number) {
        setVisionDigit((current) => {
            const next = current === digit ? null : digit;
            setNotice(next ? format(copy.visionActive, { number: next }) : copy.visionHint);
            return next;
        });
    }

    function padPointerDown(digit: number) {
        holdFired.current = false;
        window.clearTimeout(holdTimer.current);
        holdTimer.current = window.setTimeout(() => {
            holdFired.current = true;
            toggleVision(digit);
        }, 320);
    }

    function padPointerClear() {
        window.clearTimeout(holdTimer.current);
    }

    function padClick(digit: number) {
        if (holdFired.current) {
            holdFired.current = false;
            return;
        }
        enter(digit);
    }

    function keyboard(event: KeyboardEvent<HTMLElement>) {
        const target = event.target as HTMLElement;
        if (target.closest('[role="dialog"], [role="alertdialog"]') || settingsOpen || confirmReset !== null) return;
        if (event.key === 'Escape') {
            if (paused) setPaused(false);
            else if (hint) setHint(null);
            else if (visionDigit) setVisionDigit(null);
            return;
        }
        if (target.closest('input, select, textarea, [contenteditable="true"]')) return;
        if (!board || status !== 'playing' || finished || selected < 0) return;
        if ((event.key === 'Enter' || event.key === ' ') && target.closest('button')) return;
        if (inputBlocked) return;
        const key = event.key;
        if (event.shiftKey && /^Digit[1-9]$/.test(event.code)) {
            event.preventDefault();
            toggleVision(Number(event.code.slice(5)));
        } else if (/^[1-9]$/.test(key)) {
            event.preventDefault();
            enter(Number(key));
        } else if (key === 'Backspace' || key === 'Delete' || key === '0') {
            event.preventDefault();
            erase();
        } else if (key.toLowerCase() === 'n' && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            setNotesMode((value) => !value);
        } else if (key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            undo();
        } else {
            const r = rowOf(selected);
            const c = colOf(selected);
            const next =
                key === 'ArrowUp'
                    ? Math.max(0, r - 1) * 9 + c
                    : key === 'ArrowDown'
                      ? Math.min(8, r + 1) * 9 + c
                      : key === 'ArrowLeft'
                        ? r * 9 + Math.max(0, c - 1)
                        : key === 'ArrowRight'
                          ? r * 9 + Math.min(8, c + 1)
                          : selected;
            if (key.startsWith('Arrow')) {
                event.preventDefault();
                select(next, true);
            }
        }
    }

    const controlClass =
        'min-h-10 rounded-xl border border-white/15 bg-white/5 px-1.5 py-1.5 text-xs font-bold text-teal-50 transition hover:bg-white/10 focus-visible:outline-3 focus-visible:outline-amber-300 disabled:opacity-40 sm:min-h-11 sm:px-3 sm:py-2 sm:text-sm';
    const skyProgress = mode === 'rush' ? bloomProgress * (rushLeft / RUSH_SECONDS) : bloomProgress;
    const skyBackground = skyAt(skyProgress);

    return (
        <section
            onKeyDown={keyboard}
            onPointerDown={() => unlockAudio(preferences.sound)}
            data-sg-reduced={preferences.reduceMotion}
            className="relative flex flex-col overflow-hidden rounded-none border border-teal-200/20 bg-[#0b1626] text-teal-50 max-md:h-[calc(100dvh-52px)] sm:rounded-[2rem] sm:p-6 md:grid md:w-full md:grid-cols-[auto_22rem] md:justify-center md:gap-x-4 md:gap-y-2"
        >
            <style>{SCENE_CSS}</style>
            <div className="px-2 pt-2 sm:px-0 sm:pt-0 md:contents">
                <div className="mt-1.5 flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:gap-2 sm:overflow-visible sm:pb-0 md:contents">
                    <span className="min-w-0 max-w-44 shrink-0 truncate rounded-full bg-white/10 px-2 py-1 text-[0.65rem] font-bold md:hidden">
                        {difficultyLabel}
                    </span>
                    <div className="contents md:col-start-2 md:row-start-3 md:grid md:grid-cols-3 md:gap-2 md:self-start">
                        <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2 py-1 sm:gap-2 sm:px-3 sm:py-1.5 md:flex-col md:items-start md:gap-0.5 md:rounded-2xl md:py-2">
                            <span className="hidden text-[0.65rem] font-bold text-teal-100/70 min-[420px]:inline">
                                {copy.restored}
                            </span>
                            <span data-testid="sudoku-filled" className="text-xs font-black tabular-nums sm:text-sm">
                                {board?.filled ?? 0}
                                <span className="text-xs font-bold text-teal-100/50">/81</span>
                            </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2 py-1 sm:gap-2 sm:px-3 sm:py-1.5 md:flex-col md:items-start md:gap-0.5 md:rounded-2xl md:py-2">
                            <span className="hidden text-[0.65rem] font-bold text-teal-100/70 min-[420px]:inline">
                                {copy.gardens}
                            </span>
                            <span data-testid="sudoku-gardens" className="text-xs font-black tabular-nums sm:text-sm">
                                {gardensDone}
                                <span className="text-xs font-bold text-teal-100/50">/9</span>
                            </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5 rounded-full bg-white/10 px-2 py-1 sm:gap-2 sm:px-3 sm:py-1.5 md:flex-col md:items-start md:gap-0.5 md:rounded-2xl md:py-2">
                            <span className="text-[0.65rem] font-bold text-teal-100/70">{copy.harmony}</span>
                            <span
                                data-testid="sudoku-harmony"
                                className="text-xs font-black tabular-nums text-amber-200 sm:text-sm"
                            >
                                {score}
                            </span>
                        </div>
                        {saved !== null && (
                            <p
                                data-testid="sudoku-save-status"
                                className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full bg-white/10 px-2 py-1 text-[0.65rem] font-semibold text-teal-100/60 sm:px-3 sm:py-1.5 md:col-span-3"
                            >
                                <span
                                    aria-hidden="true"
                                    className={
                                        'size-1.5 shrink-0 rounded-full ' + (saved ? 'bg-emerald-300' : 'bg-rose-300')
                                    }
                                />
                                <span className="truncate md:sr-only">
                                    {resumed ? copy.resumed + ' · ' : ''}
                                    {saved ? copy.saved : copy.unsaved}
                                </span>
                                <span className="hidden md:inline">
                                    {resumed ? copy.resumedShort + ' · ' : ''}
                                    {saved ? copy.savedShort : copy.unsavedShort}
                                </span>
                            </p>
                        )}
                        <div className="contents md:col-span-3 md:flex md:flex-wrap md:items-center md:gap-2">
                            {cascade >= 2 && (
                                <span
                                    data-testid="sudoku-cascade"
                                    className="shrink-0 rounded-full bg-amber-400/25 px-2 py-1 text-xs font-black text-amber-200 sm:px-3 sm:py-1.5"
                                >
                                    {copy.cascade} ×{cascade}
                                </span>
                            )}
                            {mode === 'rush' && (
                                <span
                                    data-testid="sudoku-rush"
                                    className={
                                        'shrink-0 rounded-full bg-rose-400/20 px-2 py-1 text-xs font-black tabular-nums text-rose-100 sm:ml-auto sm:px-3 sm:py-1.5 sm:text-sm' +
                                        (rushLeft <= 30 && !finished
                                            ? ' [animation:sg-heartbeat_1s_ease-in-out_infinite]'
                                            : '')
                                    }
                                >
                                    {duration(rushLeft)}
                                </span>
                            )}
                            <div
                                className={
                                    'hidden shrink-0 items-center gap-2 rounded-full bg-white/10 px-3 py-1.5 min-[420px]:flex md:ml-auto ' +
                                    (preferences.timer === 'always' ? 'md:flex' : 'md:hidden')
                                }
                            >
                                <span className="text-[0.65rem] font-bold text-teal-100/70">{copy.elapsed}</span>
                                <span className="text-sm font-black tabular-nums">
                                    <Clock
                                        running={running}
                                        offset={clockOffset}
                                        resetKey={clockKey}
                                        onElapsed={onElapsed}
                                        visible={preferences.timer === 'always'}
                                    />
                                </span>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="mt-1.5 hidden items-center gap-2 sm:flex md:hidden" aria-label={copy.bloom}>
                    <span className="hidden text-[0.65rem] font-black tracking-widest text-teal-100/60 sm:inline">
                        {copy.bloom}
                    </span>
                    <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/10 sm:h-2.5">
                        <div
                            className="h-full rounded-full bg-linear-to-r from-teal-300 via-emerald-300 to-amber-300 transition-[width] duration-700"
                            style={{ width: `${Math.round(bloomProgress * 100)}%` }}
                        />
                    </div>
                    <span className="text-[0.65rem] font-bold tabular-nums text-teal-100/60">
                        {rowsDone + colsDone + gardensDone}/27
                    </span>
                </div>

                {cascade >= 2 && (
                    <div
                        className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-white/10 md:col-start-2 md:row-start-4 md:mt-0"
                        aria-hidden="true"
                    >
                        <div
                            key={cascadeSeq}
                            className="h-full bg-amber-300"
                            style={{
                                width: '100%',
                                animation: `sg-cascadebar ${mode === 'rush' ? CASCADE_WINDOW_RUSH : CASCADE_WINDOW_RESTORE}ms linear forwards`,
                            }}
                        />
                    </div>
                )}

                {coach && (
                    <div className="mt-3 hidden items-start gap-2 rounded-2xl border border-amber-300/30 bg-amber-400/10 p-3 text-sm sm:flex md:col-start-1 md:row-start-2 md:mt-0 md:w-0 md:min-w-full md:max-w-[42rem]">
                        <div className="min-w-0">
                            <p className="font-black">{copy.coachTitle}</p>
                            <p className="text-teal-100/70">{copy.coachBody}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                setCoach(false);
                                updatePreferences({ coachSeen: true });
                            }}
                            className="shrink-0 rounded-lg border border-white/15 px-2 py-1 text-xs font-bold"
                        >
                            {copy.coachDone}
                        </button>
                    </div>
                )}
            </div>

            <div
                className={
                    'mt-1.5 flex min-h-7 items-center rounded-xl bg-white/10 px-2 py-1 text-xs font-semibold text-teal-50 sm:min-h-9 sm:px-3 sm:py-1.5 sm:text-sm md:col-span-2 md:row-start-1 md:mt-0 md:min-h-7 md:w-fit md:max-w-[36rem]' +
                    (coach ? ' sm:hidden' : '')
                }
                role="status"
                aria-live="polite"
            >
                {hint ? (
                    <span className="flex flex-wrap items-center gap-2">
                        <span>{hintText}</span>
                        <button
                            type="button"
                            onClick={() => placeHint(hint)}
                            className="rounded-lg bg-amber-400 px-2 py-1 text-xs font-black text-teal-950"
                        >
                            {format(copy.hintPlace, { number: hint.value })}
                        </button>
                        <span className="text-[0.65rem] font-bold text-teal-100/60">{copy.hintCost}</span>
                    </span>
                ) : visionDigit ? (
                    <span className="flex flex-wrap items-center gap-2">
                        <span>{format(copy.visionActive, { number: visionDigit })}</span>
                        <button
                            type="button"
                            onClick={() => setVisionDigit(null)}
                            className="rounded-lg bg-white/15 px-2 py-1 text-xs font-black"
                        >
                            {copy.clearVision}
                        </button>
                    </span>
                ) : (
                    <span className={'line-clamp-1 sm:line-clamp-none' + (coach ? ' sm:hidden' : '')}>
                        {notice || ' '}
                    </span>
                )}
            </div>

            <div className="mt-2 grid min-h-0 flex-1 gap-4 md:contents">
                <div
                    data-testid="sudoku-stage"
                    className="relative isolate flex h-full min-h-0 flex-col overflow-hidden shadow-2xl sm:rounded-[1.6rem] md:col-start-1 md:row-start-3 md:w-fit"
                    style={{ background: skyBackground }}
                >
                    <svg
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 w-full"
                        viewBox="0 0 100 40"
                        preserveAspectRatio="none"
                    >
                        <path d="M0 18 Q18 8 38 15 T72 12 T100 16 V40 H0 Z" fill="#0a2530" opacity="0.75" />
                        <path d="M0 28 Q25 20 50 26 T100 24 V40 H0 Z" fill="#071a24" opacity="0.9" />
                    </svg>
                    <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 bottom-0 h-10 opacity-50"
                        style={{
                            background:
                                'linear-gradient(90deg, transparent, rgba(125,211,252,.35), transparent, rgba(251,191,36,.25), transparent)',
                            backgroundSize: '220px 100%',
                            animation: 'sg-shimmer 7s linear infinite',
                        }}
                    />
                    {!preferences.reduceMotion &&
                        FLIES.slice(0, Math.round(5 + bloomProgress * 9)).map(([left, top], i) => (
                            <span
                                key={i}
                                aria-hidden="true"
                                className="pointer-events-none absolute size-1.5 rounded-full bg-amber-200 blur-[1px]"
                                style={{
                                    left: `${left}%`,
                                    top: `${top}%`,
                                    animation: `sg-float ${3 + (i % 4)}s ease-in-out ${i * 0.45}s infinite`,
                                }}
                            />
                        ))}
                    <div className="relative flex min-h-0 flex-1 flex-col justify-start px-0 pt-1 sm:px-5 sm:pt-4 md:justify-start md:pt-2 md:pb-12">
                        <div
                            className="pointer-events-none absolute inset-x-0 bottom-1 z-10 flex items-end justify-center gap-2 sm:gap-3"
                            aria-label={copy.gardens}
                        >
                            {Array.from({ length: 9 }, (_, garden) => (
                                <span
                                    key={garden}
                                    className={
                                        completed[garden + 18] ? '[animation:sg-lantern_2.4s_ease-in-out_infinite]' : ''
                                    }
                                >
                                    <Lantern lit={Boolean(completed[garden + 18])} />
                                </span>
                            ))}
                        </div>
                        <div
                            className="mx-auto mt-1 grid w-[min(100%,max(240px,calc(100dvh_-_310px)))] max-w-[640px] grid-cols-9 gap-0 rounded-none border-[3px] border-[#e6d7a8] bg-[#e6d7a8] p-0 backdrop-blur-[2px] [container-type:inline-size] sm:mt-2 sm:rounded-3xl sm:p-2 md:mt-0 md:w-[max(240px,min(1280px,calc(100vw_-_28.5rem),calc(100dvh_-_20rem)))] md:max-w-[1280px]"
                            style={{
                                background: '#e6d7a8',
                                boxShadow: '0 18px 40px rgba(0,0,0,.35), inset 0 0 0 1px rgba(120,90,20,.35)',
                            }}
                        >
                            {Array.from({ length: 81 }, (_, index) => {
                                const garden = boxOf(index);
                                const cell = board?.cells[index];
                                const isSelected = selected === index;
                                const isPeer = selected >= 0 && related(index, selected);
                                const sameDigit =
                                    selected >= 0 &&
                                    Boolean(cell?.value) &&
                                    board?.cells[selected]?.value === cell?.value;
                                const invalid = Boolean(checked && cell?.incorrect);
                                const isIgnited = Boolean(board && ignited[index] && !finished);
                                const inVision = visionHomes.has(index);
                                const inTechnique = techniqueCells.has(index);
                                const inHint = hintCells.has(index);
                                const justPlaced = lastPlaced?.index === index;
                                const label = cell
                                    ? [
                                          copy.row + ' ' + (rowOf(index) + 1),
                                          copy.column + ' ' + (colOf(index) + 1),
                                          cell.value || copy.empty,
                                          cell.given ? copy.given : '',
                                          cell.notes ? copy.pencil + ' ' + digits(cell.notes).join(', ') : '',
                                          cell.conflict ? copy.conflict : invalid ? copy.wrong : '',
                                          isIgnited ? copy.ready : '',
                                      ]
                                          .filter(Boolean)
                                          .join(', ')
                                    : '';
                                return (
                                    <button
                                        key={index}
                                        ref={(element) => {
                                            buttons.current[index] = element;
                                        }}
                                        type="button"
                                        data-testid={'sudoku-cell-' + index}
                                        data-value={cell?.value ?? 0}
                                        data-given={cell?.given ?? false}
                                        data-notes={cell?.notes ?? 0}
                                        data-conflict={cell?.conflict ?? false}
                                        data-incorrect={invalid}
                                        data-selected={isSelected}
                                        data-ignited={isIgnited}
                                        aria-label={label}
                                        aria-pressed={isSelected}
                                        tabIndex={isSelected ? 0 : -1}
                                        disabled={!board || paused}
                                        onClick={() => cellActivated(index)}
                                        onFocus={() => select(index, false)}
                                        onPointerEnter={(event) => cellSwept(index, event)}
                                        className={
                                            'relative grid aspect-square w-full touch-manipulation place-items-center overflow-hidden text-[5cqi] leading-none font-black transition-[transform,filter,box-shadow] focus-visible:outline-3 focus-visible:outline-amber-300 ' +
                                            (cell?.given
                                                ? 'border-stone-700 bg-linear-to-b from-stone-600 to-stone-800 text-amber-50 shadow-[inset_0_2px_0_rgba(255,255,255,.18),inset_0_-3px_0_rgba(0,0,0,.35)]'
                                                : cell?.value
                                                  ? cell.conflict
                                                      ? 'border-rose-300/70 bg-linear-to-b from-rose-300 to-rose-500 text-rose-950'
                                                      : 'border-amber-200/60 bg-linear-to-b from-amber-200 to-amber-400 text-teal-950 shadow-[inset_0_2px_0_rgba(255,255,255,.5),0_4px_10px_rgba(0,0,0,.35)]'
                                                  : 'border-white/10 bg-white/8 text-teal-50 hover:bg-white/15') +
                                            (isPeer && !cell?.given ? ' brightness-125' : '') +
                                            (sameDigit && !isSelected ? ' ring-2 ring-amber-200/80' : '') +
                                            (inHint && !isSelected ? ' ring-2 ring-sky-300/80' : '') +
                                            (inTechnique && !isSelected ? ' ring-2 ring-violet-300' : '') +
                                            (inVision ? ' ring-2 ring-cyan-300' : '') +
                                            (invalid ? ' brightness-75 saturate-50' : '') +
                                            (isSelected
                                                ? ' z-10 -translate-y-1 scale-[1.06] brightness-110 shadow-[0_0_18px_rgba(251,191,36,.55),0_10px_22px_rgba(0,0,0,.5)]'
                                                : '') +
                                            (colOf(index) < 8
                                                ? colOf(index) === 2 || colOf(index) === 5
                                                    ? ' border-r-[3px]'
                                                    : ' border-r'
                                                : '') +
                                            (rowOf(index) < 8
                                                ? rowOf(index) === 2 || rowOf(index) === 5
                                                    ? ' border-b-[3px]'
                                                    : ' border-b'
                                                : '')
                                        }
                                        style={{
                                            borderColor: '#e6d7a8',
                                            ...(cell && !cell.value
                                                ? {
                                                      background: `linear-gradient(160deg, ${GARDEN_TINTS[garden][0]}8c, ${GARDEN_TINTS[garden][1]}73)`,
                                                  }
                                                : {}),
                                            ...(completed[garden + 18] && !isSelected
                                                ? { boxShadow: 'inset 0 0 0 2px rgba(251,191,36,.45)' }
                                                : {}),
                                            ...(finished
                                                ? {
                                                      animation: 'sg-bloom 1s ease-out both',
                                                      animationDelay: `${garden * 140}ms`,
                                                  }
                                                : {}),
                                            ...(isIgnited && !isSelected
                                                ? { animation: 'sg-ignite 1.6s ease-in-out infinite' }
                                                : {}),
                                            ...(celebrationOrder.has(index)
                                                ? {
                                                      animation: 'sg-unitwave .9s ease-out both',
                                                      animationDelay: `${(celebrationOrder.get(index) ?? 0) * 70}ms`,
                                                  }
                                                : {}),
                                        }}
                                    >
                                        {cell?.conflict && (
                                            <svg
                                                aria-hidden="true"
                                                className="pointer-events-none absolute inset-0 size-full text-rose-900/70"
                                                viewBox="0 0 10 10"
                                                preserveAspectRatio="none"
                                            >
                                                <path
                                                    d="M0 10 L10 0 M2 10 L10 2 M0 7 L5 10"
                                                    stroke="currentColor"
                                                    strokeWidth="0.5"
                                                    fill="none"
                                                />
                                            </svg>
                                        )}
                                        {cell?.value ? (
                                            <span
                                                key={justPlaced ? `placed-${lastPlaced?.seq}` : `value-${cell.value}`}
                                                className={justPlaced ? '[animation:sg-pop_.35s_ease-out]' : ''}
                                            >
                                                {cell.value}
                                            </span>
                                        ) : cell?.notes ? (
                                            <span className="grid w-full grid-cols-3 px-1 text-[clamp(0.55rem,1.7cqi,1.4rem)] leading-tight text-teal-100/85">
                                                {numbers.map((n) => (
                                                    <span
                                                        key={n}
                                                        className={cell.notes & (1 << (n - 1)) ? '' : 'opacity-0'}
                                                    >
                                                        {n}
                                                    </span>
                                                ))}
                                            </span>
                                        ) : isIgnited ? (
                                            <span
                                                aria-hidden="true"
                                                className="size-2 rounded-full bg-amber-300 shadow-[0_0_8px_2px_rgba(251,191,36,.8)]"
                                            />
                                        ) : null}
                                        {invalid && (
                                            <span
                                                aria-hidden="true"
                                                className="absolute right-0.5 top-0 text-[0.6rem] font-black text-white"
                                            >
                                                ×
                                            </span>
                                        )}
                                        {prunedCells.includes(index) && (
                                            <span
                                                aria-hidden="true"
                                                className="pointer-events-none absolute inset-0 rounded-lg bg-cyan-300/35"
                                            />
                                        )}
                                        {justPlaced && cell?.value ? (
                                            <span
                                                aria-hidden="true"
                                                className="pointer-events-none absolute inset-0 rounded-lg border-2 border-amber-100 [animation:sg-ring_.55s_ease-out_both]"
                                            />
                                        ) : null}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                    {mode === 'rush' && rushLeft <= 30 && !finished && (
                        <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 z-10 [animation:sg-heartbeat_1.4s_ease-in-out_infinite]"
                            style={{ boxShadow: 'inset 0 0 90px rgba(244,63,94,.5)' }}
                        />
                    )}
                    {celebration && (
                        <div
                            key={celebration.seq}
                            data-testid="sudoku-celebration"
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-0 z-20 grid place-items-center overflow-hidden"
                        >
                            {Array.from({ length: 16 }, (_, i) => {
                                const ang = ((i * 137.5 + (celebration.seq % 360)) * Math.PI) / 180;
                                const r = 90 + (i % 5) * 36;
                                return (
                                    <span
                                        key={i}
                                        className="absolute size-2 rounded-full bg-amber-200 shadow-[0_0_10px_rgba(251,191,36,.9)]"
                                        style={
                                            {
                                                left: '50%',
                                                top: '46%',
                                                '--dx': `${Math.round(Math.cos(ang) * r)}px`,
                                                '--dy': `${Math.round(Math.sin(ang) * r * 0.65)}px`,
                                                animation: 'sg-burst 1.3s ease-out both',
                                                animationDelay: `${i * 24}ms`,
                                            } as CSSProperties
                                        }
                                    />
                                );
                            })}
                            <p className="relative rounded-2xl bg-black/50 px-6 py-3 text-center text-3xl font-black tracking-wide text-amber-200 shadow-[0_0_44px_rgba(251,191,36,.5)] backdrop-blur-sm [animation:sg-banner_1.6s_ease-out_both] sm:text-5xl">
                                {celebration.kind === 'garden'
                                    ? copy.unitGardenDone
                                    : celebration.kind === 'row'
                                      ? format(copy.unitRowDone, { number: celebration.index + 1 })
                                      : format(copy.unitColDone, { number: celebration.index + 1 })}
                                {mode === 'rush' && celebration.kind === 'garden' && (
                                    <span className="mt-1 block text-base font-black text-rose-200 sm:text-xl">
                                        +{GARDEN_BONUS_SECONDS}s
                                    </span>
                                )}
                            </p>
                        </div>
                    )}
                    {status !== 'playing' && (
                        <div className="absolute inset-0 grid place-items-center bg-[#0b1626]/80 p-4">
                            <div className="rounded-3xl bg-white/10 p-6 text-center shadow-lg backdrop-blur">
                                <p role="status" className="text-lg font-black">
                                    {status === 'loading' ? copy.loading : copy.error}
                                </p>
                                {status === 'error' && (
                                    <button
                                        type="button"
                                        className="mt-3 rounded-xl bg-amber-400 px-5 py-3 font-bold text-teal-950"
                                        onClick={() => {
                                            setStatus('loading');
                                            setBoard(null);
                                            setDifficulty(0);
                                            setSaved(null);
                                            setResumed(false);
                                            setNotesMode(false);
                                            setChecked(false);
                                            setHint(null);
                                            setPaused(false);
                                            setSummary(false);
                                            setAttempt((value) => value + 1);
                                        }}
                                    >
                                        {copy.retry}
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                    {paused && status === 'playing' && (
                        <div className="absolute inset-0 grid place-items-center bg-[#0b1626]/85 p-4 backdrop-blur-sm">
                            <div className="rounded-3xl bg-white/10 p-6 text-center shadow-lg">
                                <p className="text-xl font-black">{copy.paused}</p>
                                <p className="mt-1 text-sm text-teal-100/70">{copy.noPressure}</p>
                                <button
                                    ref={resume}
                                    type="button"
                                    onClick={() => setPaused(false)}
                                    className="mt-4 rounded-xl bg-amber-400 px-6 py-3 font-black text-teal-950"
                                >
                                    {copy.resume}
                                </button>
                            </div>
                        </div>
                    )}
                    {rushEnded && !finished && status === 'playing' && (
                        <div className="absolute inset-0 grid place-items-center bg-[#0b1626]/80 p-4">
                            <div className="max-w-sm rounded-3xl bg-white/10 p-6 text-center shadow-lg backdrop-blur">
                                <p className="text-xl font-black">{copy.nightFalls}</p>
                                <p className="mt-2 text-sm text-teal-100/70">{copy.rushOverBody}</p>
                                <p className="mt-2 text-sm font-black text-amber-200">
                                    {copy.harmony}: {score}
                                </p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        setRushEnded(false);
                                        setMode('restore');
                                        setNotice(copy.restoreMode);
                                    }}
                                    className="mt-4 w-full rounded-xl bg-amber-400 px-6 py-3 font-black text-teal-950"
                                >
                                    {copy.finishCalm}
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                <div className="grid min-h-0 gap-3 md:col-start-2 md:row-start-5">
                    <div
                        className={
                            'fixed inset-x-0 bottom-0 ' +
                            'z-40 grid gap-2 border-t border-white/10 bg-[#0b1626]/95 px-2 pt-2 pb-[calc(0.6rem+env(safe-area-inset-bottom))] backdrop-blur sm:rounded-t-[1.6rem] sm:border-x sm:border-t sm:bg-white/5 sm:p-4 md:static md:rounded-[1.6rem] md:border md:p-5'
                        }
                    >
                        <div className="hidden items-center gap-1.5 md:flex" role="group" aria-label={copy.difficulty}>
                            {[copy.calmShort, copy.flowShort, copy.masterShort].map((label, level) => (
                                <button
                                    key={level}
                                    type="button"
                                    data-testid={'sudoku-difficulty-' + level}
                                    aria-pressed={difficulty === level}
                                    disabled={status !== 'playing' || finished}
                                    onClick={() => requestReset(level, mode)}
                                    className={
                                        'min-h-9 flex-1 rounded-full px-2 text-xs font-black transition focus-visible:outline-3 focus-visible:outline-amber-300 disabled:opacity-40 ' +
                                        (difficulty === level
                                            ? 'bg-amber-400 text-teal-950'
                                            : 'bg-white/10 text-teal-50 hover:bg-white/20')
                                    }
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                        <div className="hidden items-center justify-between gap-2 sm:flex">
                            <div>
                                <h3 className="text-xl font-black">{copy.palette}</h3>
                                <p className="text-xs text-teal-100/60">
                                    {chosen
                                        ? copy.row +
                                          ' ' +
                                          (rowOf(selected) + 1) +
                                          ' · ' +
                                          copy.column +
                                          ' ' +
                                          (colOf(selected) + 1)
                                        : copy.select}
                                </p>
                                <p className="mt-0.5 text-[0.7rem] font-semibold text-amber-200/80">
                                    {copy.visionHint}
                                </p>
                            </div>
                            <span className="rounded-full bg-white/10 px-3 py-2 text-xs font-bold">
                                {notesMode ? copy.pencil : chosen?.value || '—'}
                            </span>
                        </div>
                        <div className="flex items-center gap-1.5" role="group" aria-label={copy.mode}>
                            <button
                                type="button"
                                data-testid="sudoku-mode-toggle-restore"
                                aria-pressed={mode === 'restore'}
                                disabled={status !== 'playing' || finished}
                                onClick={() => switchMode('restore')}
                                className={
                                    'min-h-7 shrink-0 rounded-full px-2.5 text-[0.65rem] font-black transition focus-visible:outline-3 focus-visible:outline-amber-300 disabled:opacity-40 sm:min-h-8 sm:px-3 md:min-h-9 md:px-4 md:text-xs ' +
                                    (mode === 'restore'
                                        ? 'bg-amber-400 text-teal-950'
                                        : 'bg-white/10 text-teal-50 hover:bg-white/20')
                                }
                            >
                                {copy.restoreShort}
                            </button>
                            <button
                                type="button"
                                data-testid="sudoku-mode-toggle-rush"
                                aria-pressed={mode === 'rush'}
                                disabled={status !== 'playing' || finished}
                                onClick={() => switchMode('rush')}
                                className={
                                    'min-h-7 shrink-0 rounded-full px-2.5 text-[0.65rem] font-black transition focus-visible:outline-3 focus-visible:outline-rose-300 disabled:opacity-40 sm:min-h-8 sm:px-3 md:min-h-9 md:px-4 md:text-xs ' +
                                    (mode === 'rush'
                                        ? 'bg-rose-400 text-rose-950'
                                        : 'bg-white/10 text-rose-100 hover:bg-rose-400/20')
                                }
                            >
                                {copy.rush}
                            </button>
                            {mode === 'rush' && (
                                <span className="text-[0.65rem] font-bold whitespace-nowrap text-rose-200/70">
                                    +15s {copy.garden.toLowerCase()}
                                </span>
                            )}
                        </div>
                        <div className="grid grid-cols-9 gap-1 md:grid-cols-3 md:gap-2" aria-label={copy.score}>
                            {numbers.map((number) => {
                                const done = count(number) === 9;
                                return (
                                    <button
                                        key={number}
                                        type="button"
                                        data-testid={'sudoku-number-' + number}
                                        aria-label={String(number)}
                                        aria-pressed={visionDigit === number}
                                        disabled={!editable || done}
                                        onPointerDown={() => padPointerDown(number)}
                                        onPointerUp={padPointerClear}
                                        onPointerLeave={padPointerClear}
                                        onPointerCancel={padPointerClear}
                                        onClick={() => padClick(number)}
                                        className={
                                            'grid min-h-10 touch-manipulation place-items-center rounded-xl border px-0.5 py-1 shadow-[0_3px_0_rgba(0,0,0,.4)] transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-amber-300 disabled:opacity-45 sm:min-h-14 sm:py-1.5 ' +
                                            (visionDigit === number
                                                ? 'border-cyan-300 bg-cyan-400/30 text-cyan-50'
                                                : done
                                                  ? 'border-emerald-300/60 bg-emerald-400/20 text-emerald-100'
                                                  : 'border-amber-200/40 bg-linear-to-b from-amber-200/90 to-amber-500/90 text-teal-950 hover:-translate-y-0.5')
                                        }
                                    >
                                        <span className="text-lg font-black sm:text-2xl">{number}</span>
                                        <span
                                            aria-hidden="true"
                                            className="hidden text-[0.55rem] font-bold opacity-70 min-[420px]:block"
                                        >
                                            {'◆'.repeat(Math.max(0, 9 - count(number)))}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        {notePad && <CandidatePad notes={chosen?.notes ?? 0} onToggle={toggleNote} copy={copy} />}
                        <div className="grid grid-cols-6 gap-1 sm:grid-cols-2 sm:gap-2">
                            <button
                                type="button"
                                className={controlClass + (notesMode ? ' !border-amber-300 !bg-amber-400/20' : '')}
                                aria-pressed={notesMode}
                                disabled={!active}
                                onClick={() => setNotesMode((value) => !value)}
                            >
                                {copy.pencil}
                            </button>
                            <button
                                type="button"
                                className={controlClass}
                                disabled={!active || !board?.canUndo}
                                onClick={undo}
                            >
                                {copy.undo}
                            </button>
                            <button type="button" className={controlClass} disabled={!editable} onClick={erase}>
                                {copy.erase}
                            </button>
                            <button
                                type="button"
                                className={controlClass}
                                disabled={!active || !board?.hints}
                                onClick={hintAction}
                            >
                                {copy.hint} <span data-testid="sudoku-hints">{board?.hints ?? 0}/3</span>
                            </button>
                            <button type="button" className={controlClass} disabled={!active} onClick={check}>
                                {copy.check}
                            </button>
                            <button
                                type="button"
                                className={controlClass}
                                onClick={() => requestReset(difficulty, mode)}
                            >
                                {copy.newPuzzle}
                            </button>
                        </div>
                        <p className="hidden rounded-2xl bg-black/25 p-3 text-xs leading-relaxed text-teal-100/65 md:block">
                            {copy.instructions}
                        </p>
                        <div className="hidden rounded-2xl bg-black/25 p-3 text-xs text-teal-100/70 md:block">
                            <p className="font-black text-amber-200">{copy.sanctuary}</p>
                            <p>
                                {format(copy.sanctuaryLine, { puzzles: sanctuary.puzzles, gardens: sanctuary.gardens })}
                            </p>
                            <p className="mt-1">
                                {copy.bloom}: {rowsDone + colsDone + gardensDone}/27
                            </p>
                            {sanctuary.techniques.length > 0 && (
                                <p className="mt-1">
                                    {copy.techniquesKnown}:{' '}
                                    {sanctuary.techniques
                                        .map((kind) => techniqueNames[kind as TechniqueKind] ?? kind)
                                        .join(' · ')}
                                </p>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            <output ref={stats} data-testid="sudoku-night-stats" className="sr-only" aria-hidden="true">
                {JSON.stringify({ unitsDone, gardensDone, score, bestCascade })}
            </output>
            <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
                <DialogBackdrop className="fixed inset-0 z-50 bg-[#06101f]/70" />
                <DialogContent
                    initialFocus='[data-testid="sudoku-settings-close"]'
                    finalFocus={confirmReset === null ? 'trigger' : 'none'}
                    className="fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto overscroll-contain rounded-3xl bg-[#10233c] p-5 text-teal-50 shadow-2xl"
                >
                    <div className="flex items-center justify-between gap-2">
                        <DialogTitle className="text-xl font-black">{copy.settings}</DialogTitle>
                        <DialogClose
                            aria-label={copy.close}
                            data-testid="sudoku-settings-close"
                            className="grid size-9 place-items-center rounded-full border border-white/15 bg-white/10 font-black"
                        >
                            ×
                        </DialogClose>
                    </div>
                    <div className="mt-4 grid gap-3">
                        <label className="grid gap-1 text-xs font-bold">
                            {copy.difficulty}
                            <select
                                value={difficulty}
                                onChange={(event) => requestReset(Number(event.target.value), mode)}
                                className="rounded-xl border border-white/15 bg-[#0b1626] px-3 py-3 text-sm"
                            >
                                <option value={0}>{copy.calm}</option>
                                <option value={1}>{copy.flow}</option>
                                <option value={2}>{copy.master}</option>
                            </select>
                        </label>
                        <label className="grid gap-1 text-xs font-bold">
                            {copy.mode}
                            <select
                                value={mode}
                                onChange={(event) => requestReset(difficulty, event.target.value as GameMode)}
                                className="rounded-xl border border-white/15 bg-[#0b1626] px-3 py-3 text-sm"
                            >
                                <option value="restore">{copy.restoreMode}</option>
                                <option value="rush">{copy.rushMode}</option>
                            </select>
                        </label>
                        <label className="grid gap-1 text-xs font-bold">
                            {copy.timer}
                            <select
                                value={preferences.timer}
                                onChange={(event) => updatePreferences({ timer: event.target.value as TimerMode })}
                                className="rounded-xl border border-white/15 bg-[#0b1626] px-3 py-3 text-sm"
                            >
                                <option value="off">{copy.timerOff}</option>
                                <option value="end">{copy.timerEnd}</option>
                                <option value="always">{copy.timerAlways}</option>
                            </select>
                        </label>
                        <label className="flex items-center gap-2 text-sm font-bold">
                            <input
                                type="checkbox"
                                checked={preferences.sound}
                                onChange={(event) => updatePreferences({ sound: event.target.checked })}
                                className="size-5 accent-amber-400"
                            />
                            {copy.sound}
                        </label>
                        <label className="flex items-center gap-2 text-sm font-bold">
                            <input
                                type="checkbox"
                                checked={preferences.reduceMotion}
                                onChange={(event) => updatePreferences({ reduceMotion: event.target.checked })}
                                className="size-5 accent-amber-400"
                            />
                            {copy.reduceMotion}
                        </label>
                        <p className="rounded-xl bg-white/5 p-3 text-xs leading-relaxed text-teal-100/70">
                            {copy.instructions}
                        </p>
                        <p className="rounded-xl bg-white/5 p-3 text-xs text-teal-100/70">
                            {copy.sanctuary}:{' '}
                            {format(copy.sanctuaryLine, { puzzles: sanctuary.puzzles, gardens: sanctuary.gardens })}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            setSettingsOpen(false);
                            requestReset(difficulty, mode);
                        }}
                        className="mt-4 w-full rounded-xl bg-amber-400 px-4 py-3 font-black text-teal-950"
                    >
                        {copy.newPuzzle}
                    </button>
                </DialogContent>
            </Dialog>

            <AlertDialog
                open={confirmReset !== null}
                dismissible
                onOpenChange={(open, details) => {
                    if (!open) {
                        if (details.returnValue === 'confirm' && confirmReset !== null) {
                            reset(confirmReset.level, confirmReset.mode);
                        } else {
                            setConfirmReset(null);
                        }
                    }
                }}
            >
                <AlertDialogBackdrop className="fixed inset-0 z-50 bg-[#06101f]/70" />
                <AlertDialogContent
                    initialFocus='[data-testid="sudoku-confirm-cancel"]'
                    className="fixed inset-0 z-50 m-auto h-fit max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-sm overflow-y-auto overscroll-contain rounded-3xl bg-[#10233c] p-5 text-teal-50 shadow-2xl"
                >
                    <AlertDialogTitle className="text-xl font-black">{copy.confirmTitle}</AlertDialogTitle>
                    <AlertDialogDescription className="mt-2 text-sm text-teal-100/70">
                        {copy.confirmBody}
                    </AlertDialogDescription>
                    <div className="mt-5 grid grid-cols-2 gap-2">
                        <AlertDialogClose value="cancel" data-testid="sudoku-confirm-cancel" className={controlClass}>
                            {copy.cancel}
                        </AlertDialogClose>
                        <AlertDialogClose
                            value="confirm"
                            className="rounded-xl bg-amber-400 px-4 py-3 font-black text-teal-950"
                        >
                            {copy.confirmStart}
                        </AlertDialogClose>
                    </div>
                </AlertDialogContent>
            </AlertDialog>

            {summary && finished && (
                <div
                    role="region"
                    aria-label={copy.allDone}
                    className="fixed inset-x-3 bottom-3 z-50 mx-auto max-w-md rounded-3xl border border-amber-300/40 bg-[#10233c]/95 p-4 text-teal-50 shadow-2xl backdrop-blur md:right-8 md:bottom-8 md:left-auto md:max-w-sm"
                >
                    <p className="text-xs font-black tracking-[0.2em] text-amber-200">{copy.complete}</p>
                    <h3 className="mt-1 text-2xl font-black">{copy.allDone}</h3>
                    <p className="mt-1 text-sm font-bold text-teal-100/80">
                        {preferences.timer !== 'off' ? copy.elapsed + ': ' + duration(seconds.current) + ' · ' : ''}
                        {copy.harmony}: {score} · {copy.hintsUsed}: {3 - (board?.hints ?? 0)}
                    </p>
                    <div className="mt-3 rounded-2xl bg-white/5 p-3 text-xs leading-relaxed text-teal-100/80">
                        <p className="font-black text-amber-200">{copy.gardenReading}</p>
                        <p>
                            {copy.longestCascade}: ×{bestCascade} · {copy.styleLabel}: {solvingStyle}
                        </p>
                        <p>
                            {copy.techniquesKnown}:{' '}
                            {Object.entries(puzzleTechniques)
                                .filter(([, n]) => (n ?? 0) > 0)
                                .map(([kind, n]) => `${techniqueNames[kind as TechniqueKind]} ×${n}`)
                                .join(' · ') || '—'}
                        </p>
                        <p>
                            {copy.sanctuary}:{' '}
                            {format(copy.sanctuaryLine, { puzzles: sanctuary.puzzles, gardens: sanctuary.gardens })}
                        </p>
                    </div>
                    <button
                        ref={replay}
                        type="button"
                        onClick={() => reset(difficulty, mode)}
                        className="mt-3 w-full rounded-xl bg-amber-400 px-4 py-3 font-black text-teal-950"
                    >
                        {copy.replay}
                    </button>
                </div>
            )}
        </section>
    );
}
