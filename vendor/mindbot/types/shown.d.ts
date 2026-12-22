import type { Reply } from './chat';
import { MAYBE_PRIVATE } from './maybe-private';
export { MAYBE_PRIVATE };
/** Private details in a reply (private.ts): from your files or screens, said only when the question asks for that kind;
 *  keys, tokens and passwords never, wherever they came from. */
export declare function privacy(text: string, r: Reply): Promise<Reply>;
