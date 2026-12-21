export interface Polygon {
    vertices: ArrayLike<number>;
    holes?: ArrayLike<number> | null;
    dim?: number;
    rule?: 'nonzero' | 'evenodd';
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
