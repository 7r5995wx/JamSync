const VOLUME_PREF_KEY = "jamsync_pref_listener_volume";
export const DEFAULT_LISTENER_VOLUME = 0.85;

export function clampListenerVolume(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_LISTENER_VOLUME;
  return Math.min(1, Math.max(0, Number(value.toFixed(2))));
}

export function getPreferredListenerVolume(): number {
  if (typeof window === "undefined") return DEFAULT_LISTENER_VOLUME;
  const raw = localStorage.getItem(VOLUME_PREF_KEY);
  if (!raw) return DEFAULT_LISTENER_VOLUME;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) return DEFAULT_LISTENER_VOLUME;
  return clampListenerVolume(parsed);
}

export function setPreferredListenerVolume(value: number): number {
  const clamped = clampListenerVolume(value);
  if (typeof window !== "undefined") {
    localStorage.setItem(VOLUME_PREF_KEY, String(clamped));
  }
  return clamped;
}

export function formatGainReadout(volume: number): { percentLabel: string; dbLabel: string } {
  const clamped = clampListenerVolume(volume);
  const percent = Math.round(clamped * 100);
  if (clamped <= 0.005) {
    return { percentLabel: "0%", dbLabel: "-INF dB" };
  }
  const db = 20 * Math.log10(clamped);
  return {
    percentLabel: `${percent}%`,
    dbLabel: `${db >= 0 ? "+" : ""}${db.toFixed(1)} dB`,
  };
}
