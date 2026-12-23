import type { Mind } from '../../index.js';
import { type IconName } from './icons.js';
export interface MapNode {
    id: string;
    label: string;
    /** how it is drawn: the middle, a group of things, or one of them */
    kind: 'you' | 'group' | 'person' | 'thing';
    /** what it belongs to; none for the middle */
    parent?: string;
    /** a word under its name: how it is joined, how many it holds */
    sub?: string;
    icon?: IconName;
    /** not learned yet: an outline only */
    open?: boolean;
}
export interface MapBox {
    draw(nodes: MapNode[], on?: string | null, extra?: {
        from: string;
        to: string;
    }[]): void;
}
export declare function mapBox(box: HTMLElement, o: {
    pick: (id: string) => void;
    label: string;
}): MapBox;
/** What you told, as points: you in the middle, what is joined to you around you, and what is joined to those around them. */
export declare function toldNodes(map: Mind['map'], root?: string): {
    nodes: MapNode[];
    extra: {
        from: string;
        to: string;
    }[];
};
/** The map of what you told alone, drawn once. */
export declare function drawMindMap(box: HTMLElement, map: Mind['map'], pick: (id: string) => void, on?: string | null): void;
