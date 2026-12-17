import { useEffect, useState } from 'react';
import type { GameMode, Locale } from './contracts';

export const messages = {
    en: {
        brand: 'Playroom',
        home: 'All games',
        skipToContent: 'Skip to content',
        party: 'Private party',
        eyebrow: 'A little play goes a long way',
        headline: 'Good times. For everyone.',
        intro: 'Find your next favourite game. Play instantly, right here in your browser.',
        library: 'Pick a game',
        solo: 'Solo',
        localDuel: 'Two players on this device',
        localTurns: 'Pass and play',
        localSplit: 'Split-screen',
        playMode: 'Play mode',
        play: 'Play now',
        loading: 'Loading game…',
        language: 'Language',
        noAccount: 'No downloads. No account needed.',
        unavailable: 'This game could not be loaded.',
        reload: 'Reload page',
        reloadHint: 'Reload to try again. Unsaved local progress may be lost.',
        requiresWasm: 'This game requires WebAssembly, which is unavailable in this browser.',
        requiresWebgl2: 'This 3D game requires WebGL 2, which is unavailable in this browser.',
        chooseCompatibleGame: 'Choose another game or try a browser and device that support this game.',
        partyDeviceUnsupported: 'Your room stays open. Try a supported device or ask the host to choose another game.',
        offlineDownloadAllModes:
            'This download contains every browser mode for this game. Supported modes remain available online.',
        appAbout: 'About',
        appAccount: 'Account',
        appLeaderboard: 'Leaderboard',
        appAccountBody: 'Play without an account. Game progress stays on this device.',
        signIn: 'Sign in / Sign up',
        googleContinue: 'Continue with Google',
        signOut: 'Sign out',
        signedIn: 'Signed in',
        myAccount: 'My account',
        privatePlay: 'Play a private multiplayer game',
        accountResults:
            'Scores in private rooms remain temporary. Personal saved results and public rankings are not available yet.',
        googleUnavailable: 'Google sign-in is not configured yet. You can still play as a guest.',
        googleIntro:
            'Use your Google account to sign in or create an account. Your game history stays private on this device.',
        googleCancelled: 'Sign-in cancelled. You can try again.',
        googleIdentityRejected:
            'We could not confirm your Google identity. Try another account or continue as a guest.',
        continueGuest: 'Continue as a guest',
        appLeaderboardBody: 'Public rankings are not live yet. Solo scores are practice only and stay on this device.',
        appClose: 'Close',
        gameMenu: 'Game menu',
    },
    ms: {
        brand: 'Playroom',
        home: 'Semua permainan',
        skipToContent: 'Langkau ke kandungan',
        party: 'Parti peribadi',
        eyebrow: 'Bermain menceriakan hari',
        headline: 'Keceriaan untuk semua.',
        intro: 'Temui permainan kegemaran anda. Main terus dalam pelayar web.',
        library: 'Pilih permainan',
        solo: 'Solo',
        localDuel: 'Dua pemain pada peranti ini',
        localTurns: 'Main bergilir',
        localSplit: 'Skrin berbelah',
        playMode: 'Mod permainan',
        play: 'Main sekarang',
        loading: 'Memuatkan permainan…',
        language: 'Bahasa',
        noAccount: 'Tiada muat turun. Tiada akaun diperlukan.',
        unavailable: 'Permainan ini tidak dapat dimuatkan.',
        reload: 'Muat semula halaman',
        reloadHint: 'Muat semula untuk mencuba lagi. Kemajuan yang tidak disimpan mungkin hilang.',
        requiresWasm: 'Permainan ini memerlukan WebAssembly, yang tidak tersedia dalam pelayar ini.',
        requiresWebgl2: 'Permainan 3D ini memerlukan WebGL 2, yang tidak tersedia dalam pelayar ini.',
        chooseCompatibleGame: 'Pilih permainan lain atau cuba pelayar dan peranti yang menyokong permainan ini.',
        partyDeviceUnsupported:
            'Bilik kekal terbuka. Cuba peranti yang disokong atau minta hos memilih permainan lain.',
        offlineDownloadAllModes:
            'Muat turun ini mengandungi setiap mod pelayar untuk permainan ini. Mod yang disokong kekal tersedia dalam talian.',
        appAbout: 'Tentang',
        appAccount: 'Akaun',
        appLeaderboard: 'Papan pendahulu',
        appAccountBody: 'Main tanpa akaun. Kemajuan permainan kekal pada peranti ini.',
        signIn: 'Log masuk / Daftar',
        googleContinue: 'Teruskan dengan Google',
        signOut: 'Log keluar',
        signedIn: 'Sudah log masuk',
        myAccount: 'Akaun saya',
        privatePlay: 'Main permainan berbilang pemain peribadi',
        accountResults:
            'Skor dalam bilik peribadi adalah sementara. Keputusan tersimpan peribadi dan kedudukan awam belum tersedia.',
        googleUnavailable: 'Log masuk Google belum dikonfigurasi. Anda masih boleh bermain sebagai tetamu.',
        googleIntro: 'Gunakan akaun Google untuk log masuk atau mendaftar. Sejarah permainan kekal pada peranti ini.',
        googleCancelled: 'Log masuk dibatalkan. Anda boleh cuba lagi.',
        googleIdentityRejected: 'Identiti Google tidak dapat disahkan. Cuba akaun lain atau teruskan sebagai tetamu.',
        continueGuest: 'Teruskan sebagai tetamu',
        appLeaderboardBody:
            'Kedudukan awam belum tersedia lagi. Skor solo hanya untuk latihan dan kekal pada peranti ini.',
        appClose: 'Tutup',
        gameMenu: 'Menu permainan',
    },
} satisfies Record<Locale, Record<string, string>>;

function browserLocale(): Locale {
    for (const language of navigator.languages) {
        const primary = language.toLowerCase().split('-')[0];
        if (primary === 'en' || primary === 'ms') return primary;
    }
    return 'en';
}

export function useLocale() {
    const [locale, setLocale] = useState<Locale>(() => {
        if (typeof window === 'undefined') return 'en';
        try {
            const stored = window.localStorage.getItem('portal.locale');
            if (stored === 'en' || stored === 'ms') return stored;
        } catch {
            return browserLocale();
        }
        return browserLocale();
    });

    useEffect(() => {
        document.documentElement.lang = locale;
        try {
            window.localStorage.setItem('portal.locale', locale);
        } catch {
            return;
        }
    }, [locale]);

    return [locale, setLocale] as const;
}

export function modeLabel(mode: GameMode, locale: Locale): string {
    const copy = messages[locale];
    const labels: Record<GameMode, string> = {
        solo: copy.solo,
        party: copy.party,
        'local-duel': copy.localDuel,
        'local-turns': copy.localTurns,
        'local-split': copy.localSplit,
    };
    return labels[mode];
}
