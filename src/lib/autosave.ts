/**
 * Debounced, ordered autosave for a note. One save channel carries every change (text, folder,
 * pin), so the app never conflicts with itself; a change made elsewhere (another device) is
 * reported as a conflict instead of being overwritten.
 */
export interface NoteDraft {
  title: string;
  content: string;
  folder: string;
  pinned: boolean;
}

export type SaveStatus = "saved" | "dirty" | "saving" | "error" | "conflict" | "missing";

export type SaveOutcome =
  | { status: "saved"; version: string; savedAt: string }
  | { status: "conflict"; version: string; remote: NoteDraft }
  | { status: "missing" };

export interface AutosaveState {
  status: SaveStatus;
  lastSavedAt: string | null;
  remote: NoteDraft | null;
}

export interface AutosaveOptions {
  delay?: number;
  retryDelay?: number;
  save: (draft: NoteDraft, version: string) => Promise<SaveOutcome>;
  onState: (state: AutosaveState) => void;
}

function same(a: NoteDraft, b: NoteDraft): boolean {
  return (
    a.title === b.title && a.content === b.content && a.folder === b.folder && a.pinned === b.pinned
  );
}

export class AutosaveController {
  private draft: NoteDraft;
  private saved: NoteDraft;
  private version: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private running: Promise<void> | null = null;
  private disposed = false;
  private retried = false;
  private state: AutosaveState;

  constructor(
    initial: NoteDraft,
    version: string,
    private readonly options: AutosaveOptions,
  ) {
    this.draft = initial;
    this.saved = initial;
    this.version = version;
    this.state = { status: "saved", lastSavedAt: null, remote: null };
  }

  get current(): NoteDraft {
    return this.draft;
  }

  get hasUnsavedChanges(): boolean {
    return !same(this.draft, this.saved);
  }

  /** Record a change and save after a short pause in typing. */
  update(next: Partial<NoteDraft>, options: { immediate?: boolean } = {}) {
    if (this.disposed) return;
    this.draft = { ...this.draft, ...next };
    if (this.state.status === "conflict" || this.state.status === "missing") return;
    if (!this.hasUnsavedChanges) {
      this.clearTimer();
      if (this.state.status === "dirty") this.setState({ status: "saved" });
      return;
    }
    this.retried = false;
    if (this.state.status !== "saving") this.setState({ status: "dirty" });
    this.clearTimer();
    if (options.immediate) void this.flush();
    else this.timer = setTimeout(() => void this.flush(), this.options.delay ?? 800);
  }

  /** Save now (for example before leaving the page). Resolves when everything is saved. */
  async flush(): Promise<void> {
    this.clearTimer();
    if (this.disposed) return;
    if (this.running) {
      await this.running;
      if (this.hasUnsavedChanges && this.state.status === "dirty") return this.flush();
      return;
    }
    if (
      !this.hasUnsavedChanges ||
      this.state.status === "conflict" ||
      this.state.status === "missing"
    ) {
      return;
    }
    this.running = this.saveLoop().finally(() => {
      this.running = null;
    });
    await this.running;
  }

  retry() {
    if (this.state.status === "error") {
      this.retried = false;
      void this.flush();
    }
  }

  /** Resolve a conflict by keeping this device's version, or by taking the other version. */
  resolveConflict(keep: "mine" | "theirs") {
    const remote = this.state.remote;
    if (this.state.status !== "conflict" || !remote) return;
    if (keep === "theirs") {
      this.draft = remote;
      this.saved = remote;
      this.setState({ status: "saved", remote: null });
      return;
    }
    // Keep mine: save on top of the newer version.
    this.saved = remote;
    if (!this.hasUnsavedChanges) {
      this.setState({ status: "saved", remote: null });
      return;
    }
    this.setState({ status: "dirty", remote: null });
    void this.flush();
  }

  dispose() {
    this.disposed = true;
    this.clearTimer();
    if (this.retryTimer) clearTimeout(this.retryTimer);
  }

  private async saveLoop() {
    while (!this.disposed && this.hasUnsavedChanges) {
      const snapshot = this.draft;
      this.setState({ status: "saving" });
      let outcome: SaveOutcome;
      try {
        outcome = await this.options.save(snapshot, this.version);
      } catch {
        if (this.disposed) return;
        this.setState({ status: "error" });
        // One automatic retry; after that the owner can press Retry.
        if (!this.retried) {
          this.retried = true;
          this.retryTimer = setTimeout(() => void this.flush(), this.options.retryDelay ?? 4_000);
        }
        return;
      }
      if (this.disposed) return;
      if (outcome.status === "missing") {
        this.setState({ status: "missing" });
        return;
      }
      if (outcome.status === "conflict") {
        this.version = outcome.version;
        this.setState({ status: "conflict", remote: outcome.remote });
        return;
      }
      this.version = outcome.version;
      this.saved = snapshot;
      this.setState({
        status: this.hasUnsavedChanges ? "dirty" : "saved",
        lastSavedAt: outcome.savedAt,
      });
    }
  }

  private clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private setState(next: Partial<AutosaveState>) {
    this.state = { ...this.state, ...next };
    if (!this.disposed) this.options.onState(this.state);
  }
}
