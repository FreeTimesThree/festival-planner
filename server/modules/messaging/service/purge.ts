/** Rows deleted per statement by the purge functions. */
export const PURGE_CHUNK_SIZE = 1000;

/** Repeats a limited delete until a chunk comes back short; returns the total. */
export async function deleteInChunks(deleteChunk: (limit: number) => Promise<number>, chunkSize: number): Promise<number> {
  let total = 0;
  for (;;) {
    const n = await deleteChunk(chunkSize);
    total += n;
    if (n < chunkSize) {
      return total;
    }
  }
}
