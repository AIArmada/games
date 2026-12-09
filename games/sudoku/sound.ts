let context: AudioContext | null = null;

function audio(): AudioContext | null {
    try {
        if (!context) {
            const Ctor =
                window.AudioContext ??
                (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (!Ctor) return null;
            context = new Ctor();
        }
        if (context.state === 'suspended' || context.state === 'interrupted') void context.resume();
        return context;
    } catch {
        return null;
    }
}

export function unlockAudio(enabled: boolean) {
    if (!enabled) return;
    audio();
}

function tone(frequency: number, at: number, duration: number, type: OscillatorType, gain: number) {
    const ctx = audio();
    if (!ctx) return;
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.value = frequency;
    amp.gain.setValueAtTime(0, at);
    amp.gain.linearRampToValueAtTime(gain, at + 0.015);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(amp).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration + 0.05);
}

const SCALE = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25, 783.99];

export function playMove(digit: number, cascade: number, enabled: boolean) {
    if (!enabled) return;
    const ctx = audio();
    if (!ctx) return;
    const base = SCALE[Math.min(8, Math.max(0, digit - 1))];
    const lift = Math.pow(2, Math.min(cascade - 1, 7) / 12);
    const now = ctx.currentTime;
    tone(base * lift, now, 0.5, 'sine', 0.12);
    tone(base * lift * 2, now, 0.28, 'triangle', 0.04);
}

export function playGarden(enabled: boolean) {
    if (!enabled) return;
    const ctx = audio();
    if (!ctx) return;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((frequency, i) => tone(frequency, now + i * 0.07, 0.45, 'sine', 0.1));
}

export function playConflict(enabled: boolean) {
    if (!enabled) return;
    const ctx = audio();
    if (!ctx) return;
    tone(138, ctx.currentTime, 0.22, 'sawtooth', 0.05);
}

export function playComplete(enabled: boolean) {
    if (!enabled) return;
    const ctx = audio();
    if (!ctx) return;
    const now = ctx.currentTime;
    [261.63, 329.63, 392.0, 523.25, 659.25, 783.99, 1046.5].forEach((frequency, i) =>
        tone(frequency, now + i * 0.09, 0.9, 'sine', 0.11),
    );
}

const CHORD_MS = 5000;
const PROGRESSION: readonly (readonly number[])[] = [
    [146.83, 185.0, 220.0, 293.66],
    [123.47, 146.83, 185.0, 246.94],
    [98.0, 123.47, 146.83, 196.0],
    [82.41, 98.0, 123.47, 164.81],
];

let musicTimer: ReturnType<typeof setInterval> | null = null;
let musicMaster: GainNode | null = null;
let musicFilter: BiquadFilterNode | null = null;
let chordIndex = 0;
let progress = 0;
let musicRush = false;
let noiseBuffer: AudioBuffer | null = null;

function targetGain(): number {
    return 0.085 + progress * 0.035 + (musicRush ? 0.02 : 0);
}

function targetFilterFrequency(): number {
    return Math.min(2400, 700 + progress * 600 + (musicRush ? 800 : 0));
}

function padTone(
    ctx: AudioContext,
    filter: BiquadFilterNode,
    frequency: number,
    at: number,
    duration: number,
    type: OscillatorType,
    gain: number,
) {
    const osc = ctx.createOscillator();
    const amp = ctx.createGain();
    osc.type = type;
    osc.frequency.value = frequency;
    amp.gain.setValueAtTime(0, at);
    amp.gain.linearRampToValueAtTime(gain, at + 1.2);
    amp.gain.setValueAtTime(gain, at + duration - 1.5);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    osc.connect(amp).connect(filter);
    osc.start(at);
    osc.stop(at + duration + 0.05);
}

function playChord(ctx: AudioContext, filter: BiquadFilterNode) {
    const chord = PROGRESSION[chordIndex % PROGRESSION.length];
    chordIndex = (chordIndex + 1) % PROGRESSION.length;
    const now = ctx.currentTime;
    for (const frequency of chord) {
        padTone(ctx, filter, frequency, now, 6, 'sine', 0.4);
        padTone(ctx, filter, frequency * 2, now, 6, 'triangle', 0.1);
    }
    if (musicRush) {
        chord.forEach((frequency, i) => {
            padTone(ctx, filter, frequency * 4, now + 0.6 + i * 0.9, 1.6, 'sine', 0.12);
        });
    }
}

export function startMusic(enabled: boolean) {
    if (!enabled || musicTimer !== null) return;
    try {
        const ctx = audio();
        if (!ctx) return;
        const master = ctx.createGain();
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = targetFilterFrequency();
        filter.Q.value = 0.5;
        master.gain.value = 0;
        filter.connect(master).connect(ctx.destination);
        musicMaster = master;
        musicFilter = filter;
        master.gain.setTargetAtTime(targetGain(), ctx.currentTime, 0.8);
        chordIndex = 0;
        playChord(ctx, filter);
        musicTimer = setInterval(() => {
            try {
                const current = audio();
                if (!current || !musicFilter) return;
                playChord(current, musicFilter);
            } catch {
                stopMusic();
            }
        }, CHORD_MS);
    } catch {
        stopMusic();
    }
}

export function stopMusic() {
    if (musicTimer !== null) {
        clearInterval(musicTimer);
        musicTimer = null;
    }
    const master = musicMaster;
    const filter = musicFilter;
    musicMaster = null;
    musicFilter = null;
    chordIndex = 0;
    if (!master) return;
    try {
        const ctx = audio();
        if (ctx) {
            const now = ctx.currentTime;
            master.gain.cancelScheduledValues(now);
            master.gain.setValueAtTime(master.gain.value, now);
            master.gain.linearRampToValueAtTime(0, now + 0.08);
        }
        setTimeout(() => {
            try {
                master.disconnect();
                filter?.disconnect();
            } catch {
                return;
            }
        }, 150);
    } catch {
        return;
    }
}

export function setMusicIntensity(nextProgress: number, rush: boolean) {
    progress = Number.isFinite(nextProgress) ? Math.min(1, Math.max(0, nextProgress)) : 0;
    musicRush = rush;
    if (!musicMaster || !musicFilter) return;
    try {
        const ctx = audio();
        if (!ctx) return;
        const now = ctx.currentTime;
        musicMaster.gain.setTargetAtTime(targetGain(), now, 0.5);
        musicFilter.frequency.setTargetAtTime(targetFilterFrequency(), now, 0.5);
    } catch {
        return;
    }
}

function whoosh(at: number) {
    const ctx = audio();
    if (!ctx) return;
    if (!noiseBuffer) {
        noiseBuffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.4), ctx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    const source = ctx.createBufferSource();
    source.buffer = noiseBuffer;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 0.8;
    band.frequency.setValueAtTime(400, at);
    band.frequency.exponentialRampToValueAtTime(2400, at + 0.3);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0, at);
    amp.gain.linearRampToValueAtTime(0.08, at + 0.12);
    amp.gain.exponentialRampToValueAtTime(0.0001, at + 0.4);
    source.connect(band).connect(amp).connect(ctx.destination);
    source.start(at);
    source.stop(at + 0.45);
}

export function playUnit(big: boolean, enabled: boolean) {
    if (!enabled) return;
    const ctx = audio();
    if (!ctx) return;
    try {
        const now = ctx.currentTime;
        const frequencies = big ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
        frequencies.forEach((frequency, i) => tone(frequency, now + i * 0.07, 0.5, 'sine', 0.14));
        tone(98, now, 0.35, 'sine', 0.16);
        whoosh(now);
    } catch {
        return;
    }
}

export function playTick(enabled: boolean) {
    if (!enabled) return;
    const ctx = audio();
    if (!ctx) return;
    tone(880, ctx.currentTime, 0.09, 'sine', 0.07);
}
