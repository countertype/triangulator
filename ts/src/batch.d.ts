import type {FillRule, NumericArray} from './types.js';

export interface Polygon {
    vertices: NumericArray;
    holes?: NumericArray | null;
    dim?: number;
    rule?: FillRule;
}

export interface Mesh {
    triangles: Uint32Array;
    vertices: Float64Array;
}

export interface BatchResults extends Iterable<Mesh | null> {
    readonly length: number;
    get(index: number): Mesh | null;
}

/** Reusable Node worker pool. Await each batch before submitting another */
export class BatchTriangulator {
    constructor(threads?: number);
    triangulate(polygons: readonly Polygon[]): Promise<BatchResults>;
    cdt(polygons: readonly Polygon[]): Promise<BatchResults>;
    close(): Promise<void>;
}
