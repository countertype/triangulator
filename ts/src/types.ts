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
    grow(slots: number): void;
    copy(from: number, to: number, length: number): void;
    split(from: number, to: number, length: number): number;
    cut(start: number, end: number, step: number, filled: number, incoming?: number): void;
}
