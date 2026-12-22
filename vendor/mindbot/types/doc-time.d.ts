/** One document's time, spent across every stage that works on it (reading, its lines and fields, what its sentences
 *  teach): each stage opens it while it works and closes it after, so time spent on other documents in between is
 *  never counted. Over once it has run `ms`. */
export declare class Budget {
    readonly ms: number;
    private used;
    private since;
    constructor(ms?: number);
    open(): this;
    close(): this;
    spent(): number;
    over(): boolean;
}
