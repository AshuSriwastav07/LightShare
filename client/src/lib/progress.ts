import type { Snapshot } from './types';

const HISTORY_LIMIT = 48;
const WINDOW_MS = 1000;

/** Holds transfer state and pushes it to the UI at most ~5 times a second, so React never slows the pipe. */
export class Progress {
  state: Snapshot = {
    phase: 'waiting',
    files: [],
    total: 0,
    done: 0,
    speed: 0,
    avgSpeed: 0,
    minSpeed: null,
    maxSpeed: 0,
    speedHistory: [],
    eta: null,
  };
  private timer: ReturnType<typeof setInterval> | undefined;
  private startedAt = 0;
  private lastDone = 0;
  private lastAt = 0;
  private window: Array<{ at: number; done: number }> = [];

  constructor(private onChange: (s: Snapshot) => void) {}

  emit(patch: Partial<Snapshot> = {}) {
    Object.assign(this.state, patch);
    this.onChange({
      ...this.state,
      files: this.state.files.map((f) => ({ ...f })),
      speedHistory: [...this.state.speedHistory],
    });
  }

  start() {
    const now = performance.now();
    this.startedAt = now;
    this.lastAt = now;
    this.lastDone = this.state.done;
    this.window = [{ at: now, done: this.state.done }];
    this.state.speed = 0;
    this.state.avgSpeed = 0;
    this.state.minSpeed = null;
    this.state.maxSpeed = 0;
    this.state.speedHistory = [];
    this.timer = setInterval(() => this.sample(), 200);
    this.emit({ phase: 'transferring' });
  }

  private sample() {
    const now = performance.now();
    const seconds = (now - this.lastAt) / 1000;
    if (seconds <= 0) return;

    const done = this.state.done;
    const instant = (done - this.lastDone) / seconds;
    const speed = this.state.speed ? this.state.speed * 0.75 + instant * 0.25 : instant;
    this.lastAt = now;
    this.lastDone = done;

    const totalSec = (now - this.startedAt) / 1000;
    const avgSpeed = totalSec > 0 ? done / totalSec : 0;

    // 1s rolling window avoids fake 0.0 MB/s dips between ACKs and keeps min/max honest.
    this.window.push({ at: now, done });
    while (this.window.length > 2 && now - this.window[0].at > WINDOW_MS) {
      this.window.shift();
    }
    const oldest = this.window[0];
    const windowSec = (now - oldest.at) / 1000;
    let { minSpeed, maxSpeed } = this.state;
    if (done > 0 && windowSec >= 0.75) {
      const windowSpeed = (done - oldest.done) / windowSec;
      if (windowSpeed > 0) {
        minSpeed = minSpeed === null ? windowSpeed : Math.min(minSpeed, windowSpeed);
        maxSpeed = Math.max(maxSpeed, windowSpeed);
      }
    } else if (speed > 0 && done > 0) {
      maxSpeed = Math.max(maxSpeed, speed);
    }

    const speedHistory = this.state.speedHistory;
    if (done > 0 || speed > 0) {
      speedHistory.push(speed);
      if (speedHistory.length > HISTORY_LIMIT) speedHistory.shift();
    }

    const eta =
      speed >= 16 * 1024 ? Math.max(0, (this.state.total - done) / speed) : null;
    this.emit({
      speed,
      avgSpeed,
      minSpeed,
      maxSpeed,
      eta,
    });
  }

  stop() {
    clearInterval(this.timer);
    if (this.startedAt > 0 && this.state.done > 0) {
      const totalSec = (performance.now() - this.startedAt) / 1000;
      if (totalSec > 0) {
        this.state.avgSpeed = this.state.done / totalSec;
      }
    }
  }
}
