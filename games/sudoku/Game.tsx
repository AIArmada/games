import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { completedUnits, createScene } from './scene';
import type { Cell, Focus, HitArea, SceneStats, SudokuScene } from './scene';
import { loadRules } from './wasm';
import type { Rules } from './wasm';
import { restore, save } from './checkpoint';
import { findHint } from './hints';
import type { Hint } from './hints';
import { defaultPreferences, loadPreferences, savePreferences } from './preferences';
import type { Preferences, TimerMode } from './preferences';

const en = {
    eyebrow: 'THE CRYSTAL COLLECTION',
    title: 'A puzzle worth getting lost in.',
    subtitle: 'Restore the nine crystal gardens. Every solved row, column and garden comes alive.',
    difficulty: 'Puzzle level',
    calm: 'Calm · 42 clues',
    flow: 'Flow · 35 clues',
    master: 'Master · 28 clues',
    newPuzzle: 'New puzzle',
    graphics: 'Graphics',
    standard: 'Standard',
    low: 'Low',
    loading: 'Polishing the crystals…',
    error: 'This device could not start the 3D board.',
    retry: 'Try again',
    restored: 'Tiles placed',
    gardens: 'Gardens restored',
    elapsed: 'Time',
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
        'Fill every row, column and 3×3 garden with 1–9. Select a tile, then tap a number. Use arrow keys to move, 1–9 to enter, N for notes and Backspace to erase.',
    board: 'Sudoku crystal board',
    noPressure: 'No time limit. Enjoy the puzzle at your own pace.',
    score: 'Numbers remaining',
    saved: 'Progress saved on this device',
    unsaved: 'Progress is not saved in this browser',
    resumed: 'Puzzle resumed',
    settings: 'Settings',
    close: 'Close',
    timer: 'Timer',
    timerOff: 'Off',
    timerEnd: 'At the end',
    timerAlways: 'Always',
    reduceMotion: 'Reduce motion',
    level: 'Level',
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
    coachBody: 'Pick a tile, then choose a number. Press N for notes, Backspace to erase.',
    coachDone: 'Got it',
    candidatePad: 'Candidate notes',
    completeAnnounce: 'Puzzle complete.',
    settingsHelp: 'How to play',
    focusHint: 'This unit contains the next deduction.',
} as const;

const ms: { [K in keyof typeof en]: string } = {
    eyebrow: 'KOLEKSI KRISTAL',
    title: 'Teka-teki yang memukau.',
    subtitle: 'Pulihkan sembilan taman kristal. Setiap baris, lajur dan taman yang lengkap akan bersinar.',
    difficulty: 'Tahap teka-teki',
    calm: 'Tenang · 42 petunjuk',
    flow: 'Lancar · 35 petunjuk',
    master: 'Pakar · 28 petunjuk',
    newPuzzle: 'Teka-teki baharu',
    graphics: 'Grafik',
    standard: 'Standard',
    low: 'Rendah',
    loading: 'Menggilap kristal…',
    error: 'Peranti ini tidak dapat memulakan papan 3D.',
    retry: 'Cuba lagi',
    restored: 'Jubin diisi',
    gardens: 'Taman dipulihkan',
    elapsed: 'Masa',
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
        'Isi setiap baris, lajur dan taman 3×3 dengan 1–9. Pilih jubin dan tekan nombor. Gunakan kekunci anak panah, 1–9, N untuk catatan dan Backspace untuk memadam.',
    board: 'Papan kristal Sudoku',
    noPressure: 'Tiada had masa. Nikmati permainan mengikut rentak anda.',
    score: 'Nombor berbaki',
    saved: 'Kemajuan disimpan pada peranti ini',
    unsaved: 'Kemajuan tidak disimpan dalam pelayar ini',
    resumed: 'Teka-teki disambung',
    settings: 'Tetapan',
    close: 'Tutup',
    timer: 'Pemasa',
    timerOff: 'Mati',
    timerEnd: 'Di akhir',
    timerAlways: 'Sentiasa',
    reduceMotion: 'Kurangkan gerakan',
    level: 'Tahap',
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
    confirmBody: 'Jawapan dan catatan semasa akan diganti.',
    cancel: 'Batal',
    confirmStart: 'Mulakan teka-teki',
    coachTitle: 'Cara bermain',
    coachBody: 'Pilih jubin, kemudian pilih nombor. Tekan N untuk catatan, Backspace untuk memadam.',
    coachDone: 'Faham',
    candidatePad: 'Catatan calon',
    completeAnnounce: 'Teka-teki selesai.',
    settingsHelp: 'Cara bermain',
    focusHint: 'Unit ini mengandungi pentolak seterusnya.',
};

const translations: Record<Locale, { [K in keyof typeof en]: string }> = { en, ms };

type Board = { cells: Cell[]; filled: number; hints: number; canUndo: boolean; finished: boolean };
type Status = 'loading' | 'playing' | 'error';
const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];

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

function GardenMarkers({ completed, copy }: { completed: boolean[]; copy: (typeof translations)[Locale] }) {
    return (
        <div className="mt-1 flex flex-wrap gap-1" aria-label={copy.gardens}>
            {completed.map((done, index) => (
                <span
                    key={index}
                    role="img"
                    aria-label={copy.garden + ' ' + (index + 1) + ': ' + (done ? copy.gardenDone : copy.gardenPending)}
                    className={
                        'size-1.5 rounded-full border transition sm:size-2 ' +
                        (done
                            ? 'border-[#c69a37] bg-[#e7bd5d] shadow-[0_0_6px_#e7bd5d]'
                            : 'border-[#b8cfc1] bg-white/60')
                    }
                />
            ))}
        </div>
    );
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
                            'grid min-h-10 place-items-center rounded-lg border text-sm font-black transition focus-visible:outline-3 focus-visible:outline-[#bc8b31] ' +
                            (active
                                ? 'border-[#3b9379] bg-[#dff3e6] text-[#175b4c]'
                                : 'border-[#d5e4d6] bg-white/80 text-[#476b5a] hover:bg-[#eef8ef]')
                        }
                    >
                        {number}
                    </button>
                );
            })}
        </div>
    );
}

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const canvas = useRef<HTMLCanvasElement>(null);
    const buttons = useRef<(HTMLButtonElement | null)[]>([]);
    const engine = useRef<{ rules: Rules; scene: SudokuScene; seed: number } | null>(null);
    const seconds = useRef(0);
    const stats = useRef<HTMLOutputElement>(null);
    const replay = useRef<HTMLButtonElement>(null);
    const resume = useRef<HTMLButtonElement>(null);
    const restoredFinished = useRef(false);
    const saveLatest = useRef<() => void>(() => {});
    const [board, setBoard] = useState<Board | null>(null);
    const [layout, setLayout] = useState<HitArea[]>([]);
    const [selected, setSelected] = useState(-1);
    const [notes, setNotes] = useState(false);
    const [checked, setChecked] = useState(false);
    const [notice, setNotice] = useState('');
    const [hint, setHint] = useState<Hint | null>(null);
    const [difficulty, setDifficulty] = useState(0);
    const [status, setStatus] = useState<Status>('loading');
    const [attempt, setAttempt] = useState(0);
    const [saved, setSaved] = useState<boolean | null>(null);
    const [resumed, setResumed] = useState(false);
    const [settings, setSettings] = useState(false);
    const [confirmReset, setConfirmReset] = useState<number | null>(null);
    const [paused, setPaused] = useState(false);
    const [coach, setCoach] = useState(false);
    const [summary, setSummary] = useState(false);
    const [preferences, setPreferences] = useState<Preferences>(() => defaultPreferences());
    const [compactUI, setCompactUI] = useState(
        () => typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches,
    );
    const [clockKey, setClockKey] = useState(0);
    const [clockOffset, setClockOffset] = useState(0);
    const quality = preferences.quality;

    const finished = board?.finished ?? false;
    const completed = useMemo(() => (board ? completedUnits(board.cells) : []), [board]);
    const rows = completed.slice(0, 9).filter(Boolean).length;
    const columns = completed.slice(9, 18).filter(Boolean).length;
    const gardens = completed.slice(18).filter(Boolean).length;
    const hasProgress = Boolean(
        board && !finished && board.cells.some((cell) => !cell.given && (cell.value || cell.notes)),
    );
    const chosen = board && selected >= 0 ? board.cells[selected] : null;
    const editable = status === 'playing' && Boolean(chosen && !chosen.given) && !finished && !paused;
    const notePad = editable && notes;
    const active = status === 'playing' && !finished && !paused;
    const running = status === 'playing' && !finished && !paused;
    const difficultyLabel = [copy.calm, copy.flow, copy.master][difficulty];
    const unitLabel = hint
        ? (hint.unit === 'row' ? copy.hintRow : hint.unit === 'column' ? copy.hintColumn : copy.hintGarden) +
          ' ' +
          (hint.unitIndex + 1)
        : '';
    const hintText = hint
        ? format(hint.kind === 'naked' ? copy.hintNaked : copy.hintHidden, { number: hint.value, unit: unitLabel })
        : '';
    const hintFocus = useMemo<Focus | undefined>(
        () => (hint ? { unit: hint.unit, index: hint.unitIndex } : undefined),
        [hint],
    );
    const count = (value: number) => board?.cells.filter((cell) => cell.value === value).length ?? 0;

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
        const media = window.matchMedia('(max-width: 1023px)');
        const update = () => setCompactUI(media.matches);
        update();
        media.addEventListener('change', update);
        return () => media.removeEventListener('change', update);
    }, []);

    useEffect(() => {
        const element = canvas.current;
        if (!element) return;
        let cancelled = false;
        let scene: SudokuScene | undefined;
        const prefs = loadPreferences();
        setPreferences(prefs);
        const lost = (event: Event) => {
            event.preventDefault();
            setStatus('error');
        };
        element.addEventListener('webglcontextlost', lost);
        const onStats = (value: SceneStats) => {
            if (stats.current) stats.current.textContent = JSON.stringify(value);
        };
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                const checkpoint = restore(rules);
                const seed = checkpoint?.seed ?? newSeed();
                if (!checkpoint) rules.reset(seed, 0);
                scene = createScene(element, setLayout, { reduceMotion: prefs.reduceMotion, onStats });
                engine.current = { rules, scene, seed };
                const initial = read(rules);
                seconds.current = checkpoint?.seconds ?? 0;
                restoredFinished.current = Boolean(checkpoint?.finished);
                setBoard(initial);
                setSelected(checkpoint?.selected ?? initial.cells.findIndex((cell) => !cell.given));
                setDifficulty(checkpoint?.difficulty ?? 0);
                setClockOffset(seconds.current);
                setClockKey((value) => value + 1);
                setNotes(checkpoint?.pencil ?? false);
                setResumed(Boolean(checkpoint));
                setSummary(Boolean(checkpoint?.finished));
                const freshCoach = !checkpoint && !prefs.coachSeen;
                setCoach(freshCoach);
                if (freshCoach && window.matchMedia('(max-width: 1023px)').matches) setNotice(copy.coachBody);
                setStatus('playing');
            })
            .catch(() => {
                if (!cancelled) setStatus('error');
            });
        return () => {
            cancelled = true;
            element.removeEventListener('webglcontextlost', lost);
            engine.current = null;
            scene?.dispose();
        };
    }, [attempt]);

    useEffect(() => {
        if (board && status === 'playing') {
            engine.current?.scene.update(
                board.cells,
                selected,
                checked,
                board.finished && !restoredFinished.current,
                hintFocus,
            );
        }
    }, [board, selected, checked, status, hintFocus]);

    useEffect(() => {
        if (status === 'playing') engine.current?.scene.quality(quality);
    }, [quality, status]);

    useEffect(() => {
        engine.current?.scene.motion(preferences.reduceMotion);
    }, [preferences.reduceMotion]);

    useEffect(() => {
        if (!finished) {
            setSummary(false);
            return;
        }
        if (summary) return;
        const id = window.setTimeout(() => setSummary(true), preferences.reduceMotion ? 0 : 1400);
        return () => window.clearTimeout(id);
    }, [finished, preferences.reduceMotion, summary]);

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

    const saveNow = useCallback(() => {
        if (!board || status !== 'playing') return;
        const result = save({
            seed: engine.current?.seed ?? 0,
            difficulty,
            hints: board.hints,
            seconds: seconds.current,
            selected,
            pencil: notes,
            finished: board.finished,
            cells: board.cells.map((cell) => [cell.value, cell.notes]),
        });
        setSaved(result);
    }, [board, difficulty, notes, selected, status]);

    useEffect(() => {
        saveLatest.current = saveNow;
    }, [saveNow]);

    useEffect(() => {
        if (!board || status !== 'playing') return;
        const id = window.setTimeout(() => saveLatest.current(), 250);
        return () => window.clearTimeout(id);
    }, [board, difficulty, selected, notes, status]);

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
            document.removeEventListener('visibilitychange', onHide);
        };
    }, []);

    function focusCell(index: number) {
        if (index < 0) return;
        buttons.current[index]?.focus({ preventScroll: true });
    }

    function select(index: number, focus = false) {
        setSelected(index);
        if (hint && hint.index !== index) setHint(null);
        if (focus) focusCell(index);
    }

    function reset(level: number) {
        const current = engine.current;
        if (!current) return;
        current.seed = newSeed();
        current.rules.reset(current.seed, level);
        restoredFinished.current = false;
        setResumed(false);
        setSummary(false);
        setSettings(false);
        setConfirmReset(null);
        setPaused(false);
        setHint(null);
        setCoach(false);
        setChecked(false);
        setNotice('');
        const next = read(current.rules);
        setBoard(next);
        const first = next.cells.findIndex((cell) => !cell.given);
        setSelected(first);
        setDifficulty(level);
        seconds.current = 0;
        setClockOffset(0);
        setClockKey((value) => value + 1);
        setNotes(false);
        focusCell(first);
    }

    function requestReset(level: number) {
        if (hasProgress) {
            setConfirmReset(level);
            setSettings(false);
            return;
        }
        reset(level);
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
            setNotice(format(copy.notesAnnounce, { row: Math.floor(index / 9) + 1, column: (index % 9) + 1 }));
        } else {
            setNotice(format(copy.placed, { number: value, row: Math.floor(index / 9) + 1, column: (index % 9) + 1 }));
        }
    }

    function enter(value: number) {
        const rules = engine.current?.rules;
        if (!rules || status !== 'playing' || paused || selected < 0 || finished) return;
        const isNote = notes;
        const accepted = isNote ? rules.pencil(selected, value) : rules.place(selected, value);
        if (accepted) {
            const next = changed(rules);
            announceMove(next, selected, value, isNote);
            if (coach) {
                setCoach(false);
                updatePreferences({ coachSeen: true });
            }
        }
        focusCell(selected);
    }

    function erase() {
        const rules = engine.current?.rules;
        if (rules && selected >= 0 && rules.place(selected, 0)) {
            changed(rules);
            setNotice(copy.erased);
        }
        focusCell(selected);
    }

    function undo() {
        const rules = engine.current?.rules;
        const index = rules?.undo() ?? 0;
        if (rules && index > 0) {
            changed(rules);
            setNotice(copy.undone);
            select(index - 1, true);
        }
    }

    function placeHint(target: Hint) {
        const rules = engine.current?.rules;
        if (!rules) return;
        if (rules.hint(target.index)) {
            changed(rules);
            setHint(null);
            setNotice(copy.hintUsed);
            setSelected(target.index);
            focusCell(target.index);
        } else {
            setHint(null);
            setNotice(copy.hintNone);
        }
    }

    function hintAction() {
        const rules = engine.current?.rules;
        if (!rules || !board || status !== 'playing' || paused || finished) return;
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

    function unitLabelFor(found: Hint) {
        return (
            (found.unit === 'row' ? copy.hintRow : found.unit === 'column' ? copy.hintColumn : copy.hintGarden) +
            ' ' +
            (found.unitIndex + 1)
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

    function keyboard(event: KeyboardEvent<HTMLElement>) {
        const target = event.target as HTMLElement;
        if (event.key === 'Escape') {
            if (settings) setSettings(false);
            else if (confirmReset !== null) setConfirmReset(null);
            else if (paused) setPaused(false);
            else if (hint) setHint(null);
            return;
        }
        if (target.closest('input, select, textarea, [contenteditable="true"], [role="dialog"]')) return;
        if (!board || status !== 'playing' || finished || selected < 0) return;
        if ((event.key === 'Enter' || event.key === ' ') && target.closest('button')) return;
        if (paused) return;
        const key = event.key;
        if (/^[1-9]$/.test(key)) {
            event.preventDefault();
            enter(Number(key));
        } else if (key === 'Backspace' || key === 'Delete' || key === '0') {
            event.preventDefault();
            erase();
        } else if (key.toLowerCase() === 'n' && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            setNotes((value) => !value);
        } else if (key.toLowerCase() === 'z' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            undo();
        } else {
            const r = Math.floor(selected / 9);
            const c = selected % 9;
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
        'min-h-11 rounded-xl border border-[#cbded1] bg-white px-3 py-2 text-sm font-bold text-[#24594f] transition hover:bg-[#e4f3e6] focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-40';

    return (
        <section
            onKeyDown={keyboard}
            className="relative overflow-visible rounded-none border border-[#d3e6d8] bg-[#f0f7ed] text-[#214c43] sm:overflow-hidden sm:rounded-[2rem] sm:p-6"
        >
            <div className="px-3 pt-3 sm:px-0 sm:pt-0">
                <div className="hidden items-start justify-between gap-4 sm:flex">
                    <div className="max-w-xl">
                        <p className="text-xs font-black tracking-[0.22em] text-[#648f75]">{copy.eyebrow}</p>
                        <h2 className="mt-2 text-3xl font-black tracking-tight text-[#244e42] sm:text-4xl">
                            {copy.title}
                        </h2>
                        <p className="mt-2 text-sm leading-relaxed text-[#476b5a]">{copy.subtitle}</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <span className="rounded-full bg-white px-3 py-2 text-xs font-bold text-[#476b5a] shadow-sm">
                            {copy.level}: {difficultyLabel}
                        </span>
                        <button
                            type="button"
                            aria-label={copy.settings}
                            onClick={() => setSettings(true)}
                            className="grid size-11 place-items-center rounded-full border border-[#cbded1] bg-white text-lg shadow-sm transition hover:bg-[#e4f3e6] focus-visible:outline-3 focus-visible:outline-[#bc8b31]"
                        >
                            ⚙
                        </button>
                        <button
                            type="button"
                            aria-label={copy.pause}
                            disabled={!running}
                            onClick={() => setPaused(true)}
                            className="grid size-11 place-items-center rounded-full border border-[#cbded1] bg-white text-sm font-black shadow-sm transition hover:bg-[#e4f3e6] focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-40"
                        >
                            ❚❚
                        </button>
                    </div>
                </div>

                {saved !== null && (
                    <p data-testid="sudoku-save-status" className="mt-2 text-xs font-semibold text-[#476b5a]">
                        <span className="sm:hidden">
                            {copy.level}: {difficultyLabel} ·{' '}
                        </span>
                        {resumed ? copy.resumed + ' · ' : ''}
                        {saved ? copy.saved : copy.unsaved}
                    </p>
                )}

                <div className="mt-2 flex items-center gap-2 rounded-xl bg-white/80 px-2 py-1.5 sm:mt-3 sm:grid sm:grid-cols-3 sm:gap-2 sm:rounded-none sm:bg-transparent sm:p-0">
                    <div className="min-w-0 flex-1 rounded-none bg-transparent p-0 shadow-none sm:rounded-2xl sm:bg-white sm:p-4 sm:shadow-sm">
                        <p className="truncate text-[0.6rem] font-bold text-[#587768] sm:text-xs">{copy.restored}</p>
                        <p data-testid="sudoku-filled" className="text-base font-black tabular-nums sm:text-3xl">
                            {board?.filled ?? 0}
                            <span className="text-xs font-bold text-[#8aa397]">/81</span>
                        </p>
                        <progress
                            aria-label={copy.restored}
                            max={81}
                            value={board?.filled ?? 0}
                            className="mt-1 hidden h-1.5 w-full accent-[#3d9278] sm:block sm:mt-2"
                        />
                    </div>
                    <div className="min-w-0 flex-1 rounded-none bg-transparent p-0 shadow-none sm:rounded-2xl sm:bg-white sm:p-4 sm:shadow-sm">
                        <p className="truncate text-[0.6rem] font-bold text-[#587768] sm:text-xs">{copy.gardens}</p>
                        <p data-testid="sudoku-gardens" className="text-base font-black tabular-nums sm:text-3xl">
                            {gardens}
                            <span className="text-xs font-bold text-[#8aa397]">/9</span>
                        </p>
                        <GardenMarkers completed={completed.slice(18)} copy={copy} />
                        <p className="mt-1 hidden text-[0.65rem] font-semibold text-[#7b9588] sm:block">
                            {copy.rows} {rows}/9 · {copy.columns} {columns}/9
                        </p>
                    </div>
                    <div className="min-w-0 flex-1 rounded-none bg-transparent p-0 shadow-none sm:rounded-2xl sm:bg-white sm:p-4 sm:shadow-sm">
                        <p className="truncate text-[0.6rem] font-bold text-[#587768] sm:text-xs">{copy.elapsed}</p>
                        <p className="text-base font-black tabular-nums sm:text-3xl">
                            <Clock
                                running={running}
                                offset={clockOffset}
                                resetKey={clockKey}
                                onElapsed={onElapsed}
                                visible={preferences.timer === 'always'}
                            />
                        </p>
                        <p className="mt-1 hidden text-[0.65rem] leading-snug text-[#587768] sm:block">
                            {copy.noPressure}
                        </p>
                    </div>
                </div>

                {coach && (
                    <div className="mt-3 hidden items-start gap-2 rounded-2xl border border-[#dfc27c] bg-[#fff9e6] p-3 text-sm sm:flex">
                        <div className="min-w-0">
                            <p className="font-black">{copy.coachTitle}</p>
                            <p className="text-[#5c6f5f]">{copy.coachBody}</p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                setCoach(false);
                                updatePreferences({ coachSeen: true });
                            }}
                            className="shrink-0 rounded-lg border border-[#dfc27c] px-2 py-1 text-xs font-bold"
                        >
                            {copy.coachDone}
                        </button>
                    </div>
                )}

                <div className="mt-2 flex items-stretch gap-1">
                    <div
                        className="min-h-9 min-w-0 flex-1 rounded-xl bg-[#e7f2e9] px-2 py-1.5 text-xs font-semibold text-[#355e51] sm:min-h-10 sm:px-3 sm:py-2 sm:text-sm"
                        role="status"
                        aria-live="polite"
                    >
                        {hint ? (
                            <span className="flex flex-wrap items-center gap-2">
                                <span>{hintText}</span>
                                <button
                                    type="button"
                                    onClick={() => placeHint(hint)}
                                    className="rounded-lg bg-[#246e60] px-2 py-1 text-xs font-black text-white"
                                >
                                    {format(copy.hintPlace, { number: hint.value })}
                                </button>
                                <span className="text-[0.65rem] font-bold text-[#6c857e]">{copy.hintCost}</span>
                            </span>
                        ) : (
                            notice || copy.select
                        )}
                    </div>
                    <button
                        type="button"
                        aria-label={copy.pause}
                        disabled={!running}
                        onClick={() => setPaused(true)}
                        className="grid w-10 shrink-0 place-items-center rounded-xl border border-[#cbded1] bg-white text-[0.65rem] font-black text-[#24594f] shadow-sm focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-40 sm:hidden"
                    >
                        ❚❚
                    </button>
                    <button
                        type="button"
                        aria-label={copy.settings}
                        onClick={() => setSettings(true)}
                        className="grid w-10 shrink-0 place-items-center rounded-xl border border-[#cbded1] bg-white text-sm text-[#24594f] shadow-sm focus-visible:outline-3 focus-visible:outline-[#bc8b31] sm:hidden"
                    >
                        ⚙
                    </button>
                </div>
            </div>

            <div className="mt-2 grid items-start gap-4 sm:px-0 lg:grid-cols-[minmax(0,1fr)_17rem]">
                <div className="relative isolate aspect-[1.1] overflow-hidden bg-[#dceee7] shadow-inner sm:aspect-[1.18] sm:rounded-[1.6rem]">
                    <canvas
                        key={attempt}
                        ref={canvas}
                        data-testid="sudoku-canvas"
                        aria-hidden="true"
                        className="absolute inset-0 block size-full"
                    />
                    {board && status === 'playing' && (
                        <div
                            role="group"
                            aria-label={copy.board}
                            aria-hidden={paused}
                            className={'absolute inset-0 ' + (paused ? 'pointer-events-none' : '')}
                        >
                            {board.cells.map((cell, index) => {
                                const area = layout[index];
                                if (!area) return null;
                                const label = [
                                    copy.row + ' ' + (Math.floor(index / 9) + 1),
                                    copy.column + ' ' + ((index % 9) + 1),
                                    cell.value || copy.empty,
                                    cell.given ? copy.given : '',
                                    cell.notes ? copy.pencil + ' ' + digits(cell.notes).join(', ') : '',
                                    cell.conflict ? copy.conflict : checked && cell.incorrect ? copy.wrong : '',
                                ]
                                    .filter(Boolean)
                                    .join(', ');
                                const invalid = checked && cell.incorrect;
                                return (
                                    <button
                                        key={index}
                                        ref={(element) => {
                                            buttons.current[index] = element;
                                        }}
                                        type="button"
                                        data-testid={'sudoku-cell-' + index}
                                        data-value={cell.value}
                                        data-given={cell.given}
                                        data-notes={cell.notes}
                                        data-conflict={cell.conflict}
                                        data-incorrect={invalid}
                                        data-selected={selected === index}
                                        aria-label={label}
                                        aria-pressed={selected === index}
                                        tabIndex={selected === index ? 0 : -1}
                                        onClick={() => select(index)}
                                        onFocus={() => select(index, false)}
                                        className={
                                            'absolute rounded-md bg-transparent outline-offset-1 transition hover:bg-white/15 focus-visible:outline-3 focus-visible:outline-[#235e55] ' +
                                            (selected === index ? 'ring-2 ring-[#c79a37] ring-offset-1' : '')
                                        }
                                        style={{
                                            left: area.left + '%',
                                            top: area.top + '%',
                                            width: area.width + '%',
                                            height: area.height + '%',
                                        }}
                                    >
                                        {cell.conflict && (
                                            <span
                                                className="pointer-events-none absolute inset-1 rounded border-2 border-[#9d3b31]/80"
                                                aria-hidden="true"
                                            />
                                        )}
                                        {invalid && (
                                            <span
                                                className="pointer-events-none absolute right-0.5 top-0.5 text-[0.6rem] font-black text-[#2f5567]"
                                                aria-hidden="true"
                                            >
                                                ×
                                            </span>
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    )}
                    {status !== 'playing' && (
                        <div className="absolute inset-0 grid place-items-center bg-[#e5f3e9]/90 p-4">
                            <div className="rounded-3xl bg-white p-6 text-center shadow-lg">
                                <p role="status" className="text-lg font-black">
                                    {status === 'loading' ? copy.loading : copy.error}
                                </p>
                                {status === 'error' && (
                                    <button
                                        type="button"
                                        className="mt-3 rounded-xl bg-[#246e60] px-5 py-3 font-bold text-white"
                                        onClick={() => {
                                            setStatus('loading');
                                            setBoard(null);
                                            setDifficulty(0);
                                            setSaved(null);
                                            setResumed(false);
                                            setNotes(false);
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
                        <div className="absolute inset-0 grid place-items-center bg-[#e5f3e9]/85 p-4 backdrop-blur-sm">
                            <div className="rounded-3xl bg-white p-6 text-center shadow-lg">
                                <p className="text-xl font-black">{copy.paused}</p>
                                <p className="mt-1 text-sm text-[#587768]">{copy.noPressure}</p>
                                <button
                                    ref={resume}
                                    type="button"
                                    onClick={() => setPaused(false)}
                                    className="mt-4 rounded-xl bg-[#246e60] px-6 py-3 font-black text-white"
                                >
                                    {copy.resume}
                                </button>
                            </div>
                        </div>
                    )}
                </div>

                {!compactUI && (
                    <div className="grid gap-4 rounded-[1.6rem] bg-white p-4 shadow-sm sm:p-5">
                        <div className="flex items-center justify-between gap-2">
                            <div>
                                <h3 className="text-xl font-black">{copy.palette}</h3>
                                <p className="text-xs text-[#587768]">
                                    {chosen
                                        ? copy.row +
                                          ' ' +
                                          (Math.floor(selected / 9) + 1) +
                                          ' · ' +
                                          copy.column +
                                          ' ' +
                                          ((selected % 9) + 1)
                                        : copy.select}
                                </p>
                            </div>
                            <span className="rounded-full bg-[#e8f1e7] px-3 py-2 text-xs font-bold">
                                {notes ? copy.pencil : chosen?.value || '—'}
                            </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2" aria-label={copy.score}>
                            {numbers.map((number) => (
                                <button
                                    key={number}
                                    type="button"
                                    data-testid={'sudoku-number-' + number}
                                    aria-label={String(number)}
                                    disabled={!editable}
                                    onClick={() => enter(number)}
                                    className="grid min-h-14 place-items-center rounded-2xl border border-[#dbd9be] bg-linear-to-b from-[#fff8db] to-[#f1e7bc] px-1 py-2 shadow-[0_3px_0_#c4b17a] transition hover:-translate-y-0.5 active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-45 motion-reduce:transform-none"
                                >
                                    <span className="text-2xl font-black text-[#24594f]">{number}</span>
                                    <span aria-hidden="true" className="text-[0.65rem] font-bold text-[#7a815b]">
                                        {Math.max(0, 9 - count(number))}
                                    </span>
                                </button>
                            ))}
                        </div>
                        {notePad && <CandidatePad notes={chosen?.notes ?? 0} onToggle={toggleNote} copy={copy} />}
                        <div className="grid grid-cols-2 gap-2">
                            <button
                                type="button"
                                className={controlClass + (notes ? ' !border-[#3b9379] !bg-[#e2f3e8]' : '')}
                                aria-pressed={notes}
                                disabled={!active}
                                onClick={() => setNotes((value) => !value)}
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
                            <button
                                type="button"
                                className={controlClass + ' col-span-2'}
                                disabled={!active}
                                onClick={check}
                            >
                                {copy.check}
                            </button>
                        </div>
                        <button
                            type="button"
                            onClick={() => requestReset(difficulty)}
                            className="rounded-xl bg-[#246e60] px-4 py-3 font-black text-white shadow-sm transition hover:bg-[#1c5a4e] focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-45"
                        >
                            {copy.newPuzzle}
                        </button>
                    </div>
                )}
            </div>

            {compactUI && (
                <div
                    className={
                        (notePad ? '' : 'sticky bottom-0 ') +
                        'z-30 mt-2 border-t border-[#cbded1] bg-[#f0f7ed]/95 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 backdrop-blur'
                    }
                >
                    {notePad && (
                        <div className="mb-2">
                            <CandidatePad notes={chosen?.notes ?? 0} onToggle={toggleNote} copy={copy} />
                        </div>
                    )}
                    <div className="grid grid-cols-9 gap-1" aria-label={copy.score}>
                        {numbers.map((number) => (
                            <button
                                key={number}
                                type="button"
                                data-testid={'sudoku-number-' + number}
                                aria-label={String(number)}
                                disabled={!editable}
                                onClick={() => enter(number)}
                                className="grid min-h-11 place-items-center rounded-xl border border-[#dbd9be] bg-linear-to-b from-[#fff8db] to-[#f1e7bc] text-lg font-black text-[#24594f] shadow-[0_2px_0_#c4b17a] transition active:translate-y-0.5 focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-45"
                            >
                                {number}
                            </button>
                        ))}
                    </div>
                    <div className="mt-2 grid grid-cols-5 gap-1">
                        <button
                            type="button"
                            className={
                                controlClass + ' !px-1 text-xs' + (notes ? ' !border-[#3b9379] !bg-[#e2f3e8]' : '')
                            }
                            aria-pressed={notes}
                            disabled={!active}
                            onClick={() => setNotes((value) => !value)}
                        >
                            {copy.pencil}
                        </button>
                        <button
                            type="button"
                            className={controlClass + ' !px-1 text-xs'}
                            disabled={!active || !board?.canUndo}
                            onClick={undo}
                        >
                            {copy.undo}
                        </button>
                        <button
                            type="button"
                            className={controlClass + ' !px-1 text-xs'}
                            disabled={!editable}
                            onClick={erase}
                        >
                            {copy.erase}
                        </button>
                        <button
                            type="button"
                            className={controlClass + ' !px-1 text-xs'}
                            disabled={!active || !board?.hints}
                            onClick={hintAction}
                        >
                            {copy.hint} {board?.hints ?? 0}
                        </button>
                        <button
                            type="button"
                            className={controlClass + ' !px-1 text-xs'}
                            disabled={!active}
                            onClick={check}
                        >
                            {copy.check}
                        </button>
                    </div>
                </div>
            )}

            <div className="hidden px-3 pb-3 sm:block sm:px-0 sm:pb-0">
                <button
                    type="button"
                    onClick={() => requestReset(difficulty)}
                    className="mt-4 w-full rounded-xl border border-[#cbded1] bg-white/80 px-4 py-3 text-sm font-black text-[#246e60] transition hover:bg-white lg:hidden"
                >
                    {copy.newPuzzle}
                </button>
                <p className="mt-4 rounded-2xl border border-[#d5e4d6] bg-white/75 p-4 text-sm leading-relaxed text-[#476b5a]">
                    {copy.instructions}
                </p>
            </div>

            <output ref={stats} data-testid="sudoku-scene-stats" className="sr-only" aria-hidden="true" />

            {settings && (
                <div
                    className="fixed inset-0 z-50 grid place-items-center bg-[#123c35]/40 p-4"
                    role="presentation"
                    onClick={(event) => {
                        if (event.target === event.currentTarget) setSettings(false);
                    }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="sudoku-settings-title"
                        className="w-full max-w-md rounded-3xl bg-[#f7fcf5] p-5 shadow-2xl"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <h3 id="sudoku-settings-title" className="text-xl font-black">
                                {copy.settings}
                            </h3>
                            <button
                                type="button"
                                autoFocus
                                aria-label={copy.close}
                                onClick={() => setSettings(false)}
                                className="grid size-9 place-items-center rounded-full border border-[#cbded1] bg-white font-black"
                            >
                                ×
                            </button>
                        </div>
                        <div className="mt-4 grid gap-3">
                            <label className="grid gap-1 text-xs font-bold">
                                {copy.difficulty}
                                <select
                                    value={difficulty}
                                    onChange={(event) => requestReset(Number(event.target.value))}
                                    className="rounded-xl border border-[#cbded1] bg-white px-3 py-3 text-sm"
                                >
                                    <option value={0}>{copy.calm}</option>
                                    <option value={1}>{copy.flow}</option>
                                    <option value={2}>{copy.master}</option>
                                </select>
                            </label>
                            <label className="grid gap-1 text-xs font-bold">
                                {copy.graphics}
                                <select
                                    value={quality}
                                    onChange={(event) =>
                                        updatePreferences({
                                            quality: event.target.value === 'low' ? 'low' : 'standard',
                                        })
                                    }
                                    className="rounded-xl border border-[#cbded1] bg-white px-3 py-3 text-sm"
                                >
                                    <option value="standard">{copy.standard}</option>
                                    <option value="low">{copy.low}</option>
                                </select>
                            </label>
                            <label className="grid gap-1 text-xs font-bold">
                                {copy.timer}
                                <select
                                    value={preferences.timer}
                                    onChange={(event) => updatePreferences({ timer: event.target.value as TimerMode })}
                                    className="rounded-xl border border-[#cbded1] bg-white px-3 py-3 text-sm"
                                >
                                    <option value="off">{copy.timerOff}</option>
                                    <option value="end">{copy.timerEnd}</option>
                                    <option value="always">{copy.timerAlways}</option>
                                </select>
                            </label>
                            <label className="flex items-center gap-2 text-sm font-bold">
                                <input
                                    type="checkbox"
                                    checked={preferences.reduceMotion}
                                    onChange={(event) => updatePreferences({ reduceMotion: event.target.checked })}
                                    className="size-5 accent-[#3d9278]"
                                />
                                {copy.reduceMotion}
                            </label>
                            <p className="rounded-xl bg-white/80 p-3 text-xs leading-relaxed text-[#587768]">
                                {copy.instructions}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                setSettings(false);
                                requestReset(difficulty);
                            }}
                            className="mt-4 w-full rounded-xl bg-[#246e60] px-4 py-3 font-black text-white"
                        >
                            {copy.newPuzzle}
                        </button>
                    </div>
                </div>
            )}

            {confirmReset !== null && (
                <div className="fixed inset-0 z-50 grid place-items-center bg-[#123c35]/40 p-4">
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby="sudoku-confirm-title"
                        className="w-full max-w-sm rounded-3xl bg-[#f7fcf5] p-5 shadow-2xl"
                    >
                        <h3 id="sudoku-confirm-title" className="text-xl font-black">
                            {copy.confirmTitle}
                        </h3>
                        <p className="mt-2 text-sm text-[#587768]">{copy.confirmBody}</p>
                        <div className="mt-5 grid grid-cols-2 gap-2">
                            <button
                                type="button"
                                autoFocus
                                onClick={() => setConfirmReset(null)}
                                className={controlClass}
                            >
                                {copy.cancel}
                            </button>
                            <button
                                type="button"
                                onClick={() => reset(confirmReset)}
                                className="rounded-xl bg-[#246e60] px-4 py-3 font-black text-white"
                            >
                                {copy.confirmStart}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {summary && finished && (
                <div
                    role="region"
                    aria-label={copy.allDone}
                    className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-md rounded-3xl border border-[#dfc27c] bg-[#fff9e6]/95 p-4 shadow-2xl lg:bottom-8 lg:right-8 lg:left-auto lg:max-w-sm"
                >
                    <p className="text-xs font-black tracking-[0.2em] text-[#a07a24]">{copy.complete}</p>
                    <h3 className="mt-1 text-2xl font-black text-[#246e60]">{copy.allDone}</h3>
                    <p className="mt-1 text-sm font-bold text-[#5c6f5f]">
                        {preferences.timer !== 'off' ? copy.elapsed + ': ' + duration(seconds.current) + ' · ' : ''}
                        {copy.hintsUsed}: {3 - (board?.hints ?? 0)} · {copy.gardens}: 9/9
                    </p>
                    <button
                        ref={replay}
                        type="button"
                        onClick={() => reset(difficulty)}
                        className="mt-3 w-full rounded-xl bg-[#246e60] px-4 py-3 font-black text-white"
                    >
                        {copy.replay}
                    </button>
                </div>
            )}
        </section>
    );
}
