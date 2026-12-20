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
