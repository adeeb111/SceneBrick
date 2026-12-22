/** a kind of: "TCP is a transport protocol", "A router is a device that ..." */
export declare const ISA: RegExp;
/** depends on: "HTTP runs on top of TCP", "DNS uses UDP", "X relies on Y", "X is carried inside Y" */
export declare const USES: RegExp;
/** where it belongs: "TCP works at the transport layer", "IP belongs to the network layer", "X operates at layer 3" */
export declare const AT: RegExp;
/** how much: "An IPv4 address is 32 bits long", "An Ethernet MAC address has 48 bits", "The default port of HTTP is 80" */
export declare const AMOUNT: RegExp;
export declare const PORT: RegExp;
/** what it is, and is not: "TCP is reliable", "UDP is connectionless", "UDP does not guarantee delivery" */
export declare const IS: RegExp;
export declare const DOES: RegExp;
/** what holds for every one of a kind: "Every transport protocol uses port numbers", "All routers forward packets" */
export declare const EVERY: RegExp;
/** words that hedge: a sentence with them is no claim */
export declare const HEDGE: RegExp;
/** a plural's ending, to say a kind once ("routers" is "router") */
export declare const PLURAL: RegExp;
