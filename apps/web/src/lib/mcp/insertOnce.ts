// A duplicate key or lost acknowledgement can both mean the request already exists.
// Recover only the caller's exact key. The caller must still compare the submitted payload.
export async function insertOnce<T>(
  candidate: T,
  insert: (value: T) => Promise<unknown>,
  load: () => Promise<T | null>
): Promise<T> {
  try {
    await insert(candidate);
    return candidate;
  } catch (error) {
    const stored = await load();
    if (stored) return stored;
    throw error;
  }
}
