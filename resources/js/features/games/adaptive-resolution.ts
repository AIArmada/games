export function adaptiveResolution(minimum: 0.75 | 0.5 = 0.75) {
    const caps = minimum === 0.5 ? [1.5, 1, 0.75, 0.5] : [1.5, 1, 0.75];
    let level = 0;
    let elapsed = 0;
    let frames = 0;
    let fastWindows = 0;

    return (frameMs: number, deviceRatio: number, low = false) => {
        if (frameMs > 0 && frameMs <= 500) {
            elapsed += frameMs;
            frames++;
            if (elapsed >= 1500) {
                const average = elapsed / frames;
                fastWindows = average < 19 ? fastWindows + 1 : 0;
                if (average > 35) {
                    level = Math.min(level + 1, caps.length - 1);
                } else if (fastWindows >= 4) {
                    level = Math.max(level - 1, 0);
                    fastWindows = 0;
                }
                elapsed = 0;
                frames = 0;
            }
        }
        return Math.min(deviceRatio || 1, low ? 1 : caps[0], caps[level]);
    };
}
