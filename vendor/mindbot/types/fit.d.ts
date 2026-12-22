import type { Machine } from './os/env';
import type { Pressure } from './os/pressure';
export interface Fit {
    light: boolean;
    /** why, in plain words (for the app's log and MindBot.fit()) */
    why: string;
}
/** Light when the app says so, when memory is short now (tight or critical), on 8 GB or less, or on 4 cores or fewer.
 *  A browser never reports more than 8 GB (deviceMemory is capped there), so its 8 is not read as a small machine:
 *  there the cores and the pressure decide. */
export declare function fit(m: Machine | null, p: Pressure, light?: boolean): Fit;
