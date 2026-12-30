/** Frames in one Stage 1 clip (matches the native burst length). */
const MAX_FRAMES = 4;

/**
 * Frames to classify for one live scan, oldest first. Screen sharing sends a
 * burst in `frameUris`; other captures send only `imageUri`. Entries repeat
 * when the screen did not change between two burst samples.
 */
export function liveFrameUris(frame: { imageUri?: string; frameUris?: unknown }): string[] {
  const burst = Array.isArray(frame.frameUris)
    ? frame.frameUris.filter((uri): uri is string => typeof uri === 'string' && uri !== '')
    : [];
  if (burst.length) return burst.slice(-MAX_FRAMES);
  return frame.imageUri ? [frame.imageUri] : [];
}

/** Every distinct cache file a scan must delete when it ends. */
export function framesToDelete(
  frame: { imageUri?: string; frameUris?: unknown },
  cacheDirectory: string
): string[] {
  const uris = [frame.imageUri, ...(Array.isArray(frame.frameUris) ? frame.frameUris : [])];
  return [...new Set(uris)].filter(
    (uri): uri is string => typeof uri === 'string' && uri.startsWith(cacheDirectory)
  );
}
