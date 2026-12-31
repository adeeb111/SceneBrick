// The few words and ways that differ between Windows and Linux.
export const linux = typeof navigator !== 'undefined' && /Linux|X11/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent);
/** What it is called here. */
export const os = <T>(windows: T, onLinux: T): T => (linux ? onLinux : windows);
