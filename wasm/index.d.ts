export type FillRule = 'nonzero' | 'evenodd';
export type NumericArray = ArrayLike<number>;

export interface Triangulation<T extends NumericArray = NumericArray> {
    /** Each consecutive triple indexes vertices */
    triangles: number[];
    /** The original input or an extended copy with new intersection points */
    vertices: T | Float64Array;
}

export type Triangulator = <T extends NumericArray>(
    data: T,
    holeIndices?: NumericArray | null,
    dim?: number,
    rule?: FillRule
) => Triangulation<T> | null;

// Keep the declarations usable in projects without DOM or Node globals
type WasmModule = typeof globalThis extends { WebAssembly: { Module: { prototype: infer M } } } ? M : never;

/** Instantiate an independent workspace from package bytes or a compiled WebAssembly module */
export function createTriangulator(source: ArrayBuffer | ArrayBufferView | WasmModule): Triangulator;
