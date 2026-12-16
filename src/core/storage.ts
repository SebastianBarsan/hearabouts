// localStorage can throw (private mode, quota, disabled storage): never let it break the game.

const PREFIX = 'hearabouts:v1:';

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(PREFIX + key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch {
    /* storage unavailable: progress just won't persist */
  }
}

/**
 * One stored object: read it, write it, or update it in place. Fields missing from
 * what was saved take the fallback's value, so older saves pick up newer fields.
 */
export function stored<T extends object>(key: string, fallback: () => T) {
  const get = (): T => ({ ...fallback(), ...load<Partial<T>>(key, {}) });
  const set = (value: T) => save(key, value);
  return { get, set, update: (f: (value: T) => T) => set(f(get())) };
}
