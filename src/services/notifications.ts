const lastSentByTag = new Map<string, number>();

export type BrowserNotificationPermission = 'granted' | 'denied' | 'default' | 'unsupported';

let sharedAudioCtx: AudioContext | null = null;
let lastChimeAtMs = 0;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new AudioCtx();
  }
  return sharedAudioCtx;
}

/**
 * Plays a subtle, non-intrusive Web Audio API chime when a wind/storm alert fires.
 * Safely no-ops if browser autoplay policy blocks audio before user interaction.
 */
export function playAlertChime(level: 'warning' | 'watch' | 'info' = 'warning'): void {
  if (level === 'info') return;
  const nowMs = Date.now();
  if (nowMs - lastChimeAtMs < 2500) return;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
      if (ctx.state === 'suspended') return;
    }

    lastChimeAtMs = nowMs;
    const baseTime = ctx.currentTime + 0.01;
    const notes = level === 'warning' ? [659.25, 880.0] : [587.33];

    notes.forEach((freq, idx) => {
      const start = baseTime + idx * 0.14;
      const duration = level === 'warning' ? 0.22 : 0.18;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.09, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + duration + 0.02);
    });
  } catch {
    // Ignore audio errors in restricted browser contexts
  }
}

export function getNotificationPermission(): BrowserNotificationPermission {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') return 'granted';
  try {
    const result = await Notification.requestPermission();
    return result;
  } catch {
    return 'denied';
  }
}

export function sendBrowserNotification(params: {
  title: string;
  body: string;
  tag: string;
  cooldownMs?: number;
  enabled: boolean;
}): boolean {
  if (!params.enabled) return false;
  if (getNotificationPermission() !== 'granted') return false;

  const now = Date.now();
  const cooldown = params.cooldownMs ?? 60_000;
  const last = lastSentByTag.get(params.tag) ?? 0;
  if (now - last < cooldown) return false;

  try {
    new Notification(params.title, {
      body: params.body,
      tag: params.tag,
    });
    lastSentByTag.set(params.tag, now);
    return true;
  } catch {
    return false;
  }
}
