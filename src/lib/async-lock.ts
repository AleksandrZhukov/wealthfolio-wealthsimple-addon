export class AsyncLock {
  private locked = false;
  private queue: (() => void)[] = [];

  async acquire(): Promise<() => void> {
    if (!this.locked) {
      this.locked = true;
      return () => this.release();
    }
    return new Promise((resolve) => {
      this.queue.push(() => resolve(() => this.release()));
    });
  }

  tryAcquire(): (() => void) | null {
    if (this.locked) return null;
    this.locked = true;
    return () => this.release();
  }

  isLocked(): boolean {
    return this.locked;
  }

  // Hands the lock straight to the next waiter, so `locked` stays true across the handoff.
  private release(): void {
    const next = this.queue.shift();
    if (next) next();
    else this.locked = false;
  }
}

export async function withLock<T>(lock: AsyncLock, fn: () => Promise<T>): Promise<T> {
  const release = await lock.acquire();
  try {
    return await fn();
  } finally {
    release();
  }
}
