export async function parseJsonSafely<T extends Record<string, unknown> = Record<string, unknown>>(
  res: Response,
): Promise<T & { error?: string }> {
  const text = await res.text();
  if (!text) {
    return {} as T & { error?: string };
  }
  try {
    return JSON.parse(text) as T & { error?: string };
  } catch {
    return {
      error: res.ok
        ? 'Unexpected response format from server.'
        : `Server returned status ${res.status}. Please retry in a moment.`,
    } as T & { error?: string };
  }
}
