import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import type { GameProps, Locale } from '../../resources/js/features/games/contracts';
import { completedUnits, createScene } from './scene';
import type { Cell, HitArea, Quality, SudokuScene } from './scene';
import { loadRules } from './wasm';
import type { Rules } from './wasm';
import { restore, save } from './checkpoint';

const translations = {
    en: {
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
        select: 'Select an empty tile',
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
        hintNone: 'Select a tile that needs a hint.',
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
    },
    ms: {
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
        select: 'Pilih jubin kosong',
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
        hintNone: 'Pilih jubin yang memerlukan petunjuk.',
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
    },
} satisfies Record<Locale, Record<string, string>>;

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

export default function Game({ locale }: GameProps) {
    const copy = translations[locale];
    const canvas = useRef<HTMLCanvasElement>(null);
    const buttons = useRef<(HTMLButtonElement | null)[]>([]);
    const engine = useRef<{ rules: Rules; scene: SudokuScene; seed: number } | null>(null);
    const [board, setBoard] = useState<Board | null>(null);
    const [layout, setLayout] = useState<HitArea[]>([]);
    const [selected, setSelected] = useState(-1);
    const [notes, setNotes] = useState(false);
    const [checked, setChecked] = useState(false);
    const [message, setMessage] = useState<'checked' | 'checkWrong' | 'hintUsed' | 'hintNone' | null>(null);
    const [difficulty, setDifficulty] = useState(0);
    const [quality, setQuality] = useState<Quality>('standard');
    const [status, setStatus] = useState<Status>('loading');
    const [attempt, setAttempt] = useState(0);
    const [seconds, setSeconds] = useState(0);
    const [saved, setSaved] = useState<boolean | null>(null);
    const [resumed, setResumed] = useState(false);

    useEffect(() => {
        const element = canvas.current;
        if (!element) return;
        let cancelled = false;
        let scene: SudokuScene | undefined;
        function lost(event: Event) {
            event.preventDefault();
            setStatus('error');
        }
        element.addEventListener('webglcontextlost', lost);
        void loadRules()
            .then((rules) => {
                if (cancelled) return;
                const checkpoint = restore(rules);
                const seed = checkpoint?.seed ?? newSeed();
                if (!checkpoint) rules.reset(seed, 0);
                scene = createScene(element, setLayout);
                engine.current = { rules, scene, seed };
                const initial = read(rules);
                setBoard(initial);
                setSelected(checkpoint?.selected ?? initial.cells.findIndex((cell) => !cell.given));
                setDifficulty(checkpoint?.difficulty ?? 0);
                setSeconds(checkpoint?.seconds ?? 0);
                setNotes(checkpoint?.pencil ?? false);
                setResumed(Boolean(checkpoint));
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
        if (board && status === 'playing') engine.current?.scene.update(board.cells, selected, checked, board.finished);
    }, [board, selected, checked, status]);

    useEffect(() => {
        if (status === 'playing') engine.current?.scene.quality(quality);
    }, [quality, status]);

    const finished = board?.finished ?? false;
    useEffect(() => {
        if (status !== 'playing' || finished) return;
        const interval = window.setInterval(() => {
            if (!document.hidden) setSeconds((value) => value + 1);
        }, 1000);
        return () => window.clearInterval(interval);
    }, [status, finished]);

    useEffect(() => {
        const current = engine.current;
        if (!current || status !== 'playing' || !board || selected < 0) return;
        setSaved(
            save({
                seed: current.seed,
                difficulty,
                hints: board.hints,
                seconds,
                selected,
                pencil: notes,
                cells: board.cells.map((cell) => [cell.value, cell.notes]),
            }),
        );
    }, [board, difficulty, seconds, selected, notes, status]);

    function reset(level: number) {
        const current = engine.current;
        if (!current) return;
        current.seed = newSeed();
        current.rules.reset(current.seed, level);
        setResumed(false);
        const next = read(current.rules);
        setBoard(next);
        setSelected(next.cells.findIndex((cell) => !cell.given));
        setDifficulty(level);
        setSeconds(0);
        setNotes(false);
        setChecked(false);
        setMessage(null);
    }

    function select(index: number, focus = false) {
        setSelected(index);
        if (focus) buttons.current[index]?.focus({ preventScroll: true });
    }

    function changed(rules: Rules) {
        setChecked(false);
        setMessage(null);
        setResumed(false);
        setBoard(read(rules));
    }

    function enter(value: number) {
        const rules = engine.current?.rules;
        if (!rules || status !== 'playing' || selected < 0 || finished) return;
        const accepted = notes ? rules.pencil(selected, value) : rules.place(selected, value);
        if (accepted) changed(rules);
    }

    function erase() {
        const rules = engine.current?.rules;
        if (rules && selected >= 0 && rules.place(selected, 0)) changed(rules);
    }

    function undo() {
        const rules = engine.current?.rules;
        const index = rules?.undo() ?? 0;
        if (rules && index > 0) {
            changed(rules);
            select(index - 1);
        }
    }

    function hint() {
        const rules = engine.current?.rules;
        if (!rules || selected < 0) return;
        if (rules.hint(selected)) {
            changed(rules);
            setMessage('hintUsed');
        } else {
            setMessage('hintNone');
        }
    }

    function check() {
        setChecked(true);
        setMessage(board?.cells.some((cell) => cell.incorrect) ? 'checkWrong' : 'checked');
    }

    function keyboard(event: KeyboardEvent) {
        if (!board || status !== 'playing' || finished || selected < 0) return;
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

    const chosen = board && selected >= 0 ? board.cells[selected] : null;
    const editable = status === 'playing' && Boolean(chosen && !chosen.given) && !finished;
    const active = status === 'playing' && !finished;
    const gardens = board ? completedUnits(board.cells).slice(18).filter(Boolean).length : 0;
    const controlClass =
        'min-h-12 rounded-xl border border-[#cbded1] bg-white px-3 py-2 text-sm font-bold text-[#24594f] transition hover:bg-[#e4f3e6] focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-40';
    const count = (value: number) => board?.cells.filter((cell) => cell.value === value).length ?? 0;

    return (
        <section className="grid gap-5 overflow-hidden rounded-[2rem] border border-[#d3e6d8] bg-[#f0f7ed] p-3 text-[#214c43] sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-xl">
                    <p className="text-xs font-black tracking-[0.22em] text-[#648f75]">{copy.eyebrow}</p>
                    <h2 className="mt-2 text-3xl font-black tracking-tight text-[#244e42] sm:text-4xl">{copy.title}</h2>
                    <p className="mt-2 text-sm leading-relaxed text-[#476b5a]">{copy.subtitle}</p>
                    {saved !== null && (
                        <p data-testid="sudoku-save-status" className="mt-2 text-xs font-semibold text-[#476b5a]">
                            {resumed ? copy.resumed + ' · ' : ''}
                            {saved ? copy.saved : copy.unsaved}
                        </p>
                    )}
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <label className="grid gap-1 text-xs font-bold">
                        {copy.difficulty}
                        <select
                            value={difficulty}
                            disabled={status !== 'playing'}
                            onChange={(event) => reset(Number(event.target.value))}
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
                            onChange={(event) => setQuality(event.target.value === 'low' ? 'low' : 'standard')}
                            className="rounded-xl border border-[#cbded1] bg-white px-3 py-3 text-sm"
                        >
                            <option value="standard">{copy.standard}</option>
                            <option value="low">{copy.low}</option>
                        </select>
                    </label>
                </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
                <div className="rounded-2xl bg-white p-3 sm:p-4">
                    <p className="text-xs font-bold text-[#587768]">{copy.restored}</p>
                    <p data-testid="sudoku-filled" className="text-2xl font-black tabular-nums sm:text-3xl">
                        {board?.filled ?? 0}
                        <span className="text-sm font-bold text-[#8aa397]">/81</span>
                    </p>
                    <progress
                        aria-label={copy.restored}
                        max={81}
                        value={board?.filled ?? 0}
                        className="mt-2 h-2 w-full accent-[#3d9278]"
                    />
                </div>
                <div className="rounded-2xl bg-white p-3 sm:p-4">
                    <p className="text-xs font-bold text-[#587768]">{copy.gardens}</p>
                    <p data-testid="sudoku-gardens" className="text-2xl font-black tabular-nums sm:text-3xl">
                        {gardens}
                        <span className="text-sm font-bold text-[#8aa397]">/9</span>
                    </p>
                    <progress
                        aria-label={copy.gardens}
                        max={9}
                        value={gardens}
                        className="mt-2 h-2 w-full accent-[#c9a24a]"
                    />
                </div>
                <div className="rounded-2xl bg-white p-3 sm:p-4">
                    <p className="text-xs font-bold text-[#587768]">{copy.elapsed}</p>
                    <p className="text-2xl font-black tabular-nums sm:text-3xl">{duration(seconds)}</p>
                    <p className="mt-2 text-[0.65rem] leading-snug text-[#587768]">{copy.noPressure}</p>
                </div>
            </div>

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
                <div className="relative isolate aspect-square overflow-hidden rounded-[1.6rem] bg-[#dceee7] shadow-inner sm:aspect-[1.18]">
                    <canvas
                        key={attempt}
                        ref={canvas}
                        data-testid="sudoku-canvas"
                        aria-hidden="true"
                        className="absolute inset-0 block size-full"
                    />
                    {board && status === 'playing' && (
                        <div role="group" aria-label={copy.board} onKeyDown={keyboard} className="absolute inset-0">
                            {board.cells.map((cell, index) => {
                                const area = layout[index];
                                if (!area) return null;
                                const label = [
                                    copy.row + ' ' + (Math.floor(index / 9) + 1),
                                    copy.column + ' ' + ((index % 9) + 1),
                                    cell.value || copy.empty,
                                    cell.given ? copy.given : '',
                                    cell.notes
                                        ? copy.pencil +
                                          ' ' +
                                          numbers.filter((number) => cell.notes & (1 << (number - 1))).join(', ')
                                        : '',
                                    cell.conflict ? copy.conflict : checked && cell.incorrect ? copy.wrong : '',
                                ]
                                    .filter(Boolean)
                                    .join(', ');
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
                                        data-incorrect={checked && cell.incorrect}
                                        aria-label={label}
                                        aria-pressed={selected === index}
                                        tabIndex={selected === index ? 0 : -1}
                                        onClick={() => select(index)}
                                        onFocus={() => select(index)}
                                        className="absolute rounded-md bg-transparent outline-offset-1 focus-visible:outline-3 focus-visible:outline-[#235e55]"
                                        style={{
                                            left: area.left + '%',
                                            top: area.top + '%',
                                            width: area.width + '%',
                                            height: area.height + '%',
                                        }}
                                    />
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
                                            setSeconds(0);
                                            setSaved(null);
                                            setResumed(false);
                                            setNotes(false);
                                            setChecked(false);
                                            setMessage(null);
                                            setAttempt((value) => value + 1);
                                        }}
                                    >
                                        {copy.retry}
                                    </button>
                                )}
                            </div>
                        </div>
                    )}
                    {finished && status === 'playing' && (
                        <div className="pointer-events-none absolute inset-x-3 bottom-3 rounded-2xl border border-[#dfc27c] bg-[#fff9e6]/95 p-3 text-center shadow-xl sm:inset-x-8">
                            <p role="status" className="text-2xl font-black text-[#246e60]">
                                {copy.allDone}
                            </p>
                            <p className="text-sm font-bold">{copy.complete}</p>
                        </div>
                    )}
                </div>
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
                    <div className="grid grid-cols-5 gap-2 sm:grid-cols-9 lg:grid-cols-3" aria-label={copy.score}>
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
                            disabled={!editable || !board?.hints}
                            onClick={hint}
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
                    {message && (
                        <p role="status" className="rounded-xl bg-[#edf6ed] p-3 text-sm font-bold">
                            {copy[message]}
                        </p>
                    )}
                    <button
                        type="button"
                        disabled={status !== 'playing'}
                        onClick={() => reset(difficulty)}
                        className="rounded-xl bg-[#246e60] px-4 py-3 font-black text-white shadow-sm transition hover:bg-[#1c5a4e] focus-visible:outline-3 focus-visible:outline-[#bc8b31] disabled:opacity-45"
                    >
                        {finished ? copy.replay : copy.newPuzzle}
                    </button>
                </div>
            </div>
            <p className="rounded-2xl border border-[#d5e4d6] bg-white/75 p-4 text-sm leading-relaxed text-[#476b5a]">
                {copy.instructions}
            </p>
        </section>
    );
}
