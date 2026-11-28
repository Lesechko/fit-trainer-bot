/**
 * While delivery is paused the tick runs every 30 s; log a line only when its
 * count changes, so the log shows what would go out without repeating itself.
 */
export function createChangeLogger(write: (line: string) => void): (key: string, count: number) => void {
  const last = new Map<string, number>();
  return (key, count) => {
    if (last.get(key) === count) {
      return;
    }
    last.set(key, count);
    write(`${key}: ${count}`);
  };
}
