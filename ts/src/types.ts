/** Select the filled regions of overlapping contours */
export type FillRule = 'nonzero' | 'evenodd';

/** Flat coordinates or vertex indices, including readonly arrays and numeric typed arrays */
export type NumericArray = ArrayLike<number>;

export interface Triangulation<T extends NumericArray = NumericArray> {
    /** Consecutive triples index the vertices of each triangle */
    triangles: number[];
    /** The input itself, or a copy extended with new intersection points */
    vertices: T | Float64Array;
}

// Only the CDT entry point supplies this workspace to the planar sweeps
export interface Adjacency {
    sides: Int32Array;
    begin(n: number, slots: number): void;
    cutRow(start: number, end: number, step: number, filled: number, incoming?: number): void;
    split(): number;
    cut(slot: number, right: boolean, edge: number, incoming?: number): number;
}
