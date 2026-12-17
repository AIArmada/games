export type OfflinePackAction = 'install' | 'remove';

export function offlinePackAction(installed: boolean, supported: readonly boolean[]): OfflinePackAction | null {
    if (installed) return 'remove';
    return supported.length > 0 && supported.every((value) => value) ? 'install' : null;
}
