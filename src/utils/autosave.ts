import type { SaveResponseInput, SaveResponseResult } from '../types/domain';

export type AutosaveStatus = 'idle' | 'saving' | 'saved' | 'error';

export interface AutosaveSnapshot {
  status: AutosaveStatus;
  errorMessage: string | null;
  pendingCount: number;
  failedQuestionIds: string[];
}

export interface FlushResult {
  ok: boolean;
  failedQuestionIds: string[];
  errorMessage: string | null;
}

interface PendingWrite {
  optionId: string | null;
  revision: number;
}

export const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 2000;

/**
 * Coordinates debounced optimistic autosave, monotonic revisions, in-flight race protection,
 * failure retention for retries, and strict flush-before-submit verification.
 */
export class AutosaveCoordinator {
  private readonly attemptId: string;
  private readonly saveFn: (
    input: SaveResponseInput
  ) => Promise<SaveResponseResult>;
  private readonly debounceMs: number;
  private readonly onStateChange?: (snapshot: AutosaveSnapshot) => void;

  private readonly latestRevisions = new Map<string, number>();
  private readonly pendingWrites = new Map<string, PendingWrite>();
  private readonly failedWrites = new Map<string, PendingWrite>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly inFlight = new Map<
    string,
    { revision: number; promise: Promise<boolean> }
  >();

  private lastErrorMessage: string | null = null;
  private disposed = false;

  constructor(options: {
    attemptId: string;
    initialRevisions?: Record<string, number>;
    saveFn: (input: SaveResponseInput) => Promise<SaveResponseResult>;
    debounceMs?: number;
    onStateChange?: (snapshot: AutosaveSnapshot) => void;
  }) {
    this.attemptId = options.attemptId;
    this.saveFn = options.saveFn;
    this.debounceMs = options.debounceMs ?? DEFAULT_AUTOSAVE_DEBOUNCE_MS;
    this.onStateChange = options.onStateChange;

    if (options.initialRevisions) {
      for (const [questionId, rev] of Object.entries(options.initialRevisions)) {
        this.latestRevisions.set(questionId, rev);
      }
    }
  }

  public getSnapshot(): AutosaveSnapshot {
    const failedQuestionIds = Array.from(this.failedWrites.keys());
    const pendingCount = this.pendingWrites.size + this.inFlight.size;

    let status: AutosaveStatus = 'saved';
    if (failedQuestionIds.length > 0 && pendingCount === 0) {
      status = 'error';
    } else if (pendingCount > 0) {
      status = 'saving';
    }

    return {
      status,
      errorMessage:
        failedQuestionIds.length > 0 ? this.lastErrorMessage : null,
      pendingCount,
      failedQuestionIds,
    };
  }

  private emit(): void {
    if (!this.disposed && this.onStateChange) {
      this.onStateChange(this.getSnapshot());
    }
  }

  public hasUnsavedChanges(): boolean {
    return (
      this.pendingWrites.size > 0 ||
      this.inFlight.size > 0 ||
      this.failedWrites.size > 0
    );
  }

  /**
   * Queues a debounced save for a question selection, incrementing its monotonic revision.
   * Any newer selection supersedes older pending or failed writes for the same question.
   */
  public scheduleSave(questionId: string, optionId: string | null): number {
    if (this.disposed) {
      return this.latestRevisions.get(questionId) ?? 0;
    }

    const nextRevision = (this.latestRevisions.get(questionId) ?? 0) + 1;
    this.latestRevisions.set(questionId, nextRevision);

    const write: PendingWrite = { optionId, revision: nextRevision };
    this.pendingWrites.set(questionId, write);
    this.failedWrites.delete(questionId);

    const existingTimer = this.timers.get(questionId);
    if (existingTimer) {
      clearTimeout(existingTimer);
    }

    const timer = setTimeout(() => {
      this.timers.delete(questionId);
      void this.executeSave(questionId, write);
    }, this.debounceMs);

    this.timers.set(questionId, timer);
    this.emit();
    return nextRevision;
  }

  private async executeSave(
    questionId: string,
    write: PendingWrite
  ): Promise<boolean> {
    // If an even newer write already exists, skip sending this superseded write
    const currentLatest = this.latestRevisions.get(questionId) ?? 0;
    if (write.revision < currentLatest) {
      return true;
    }

    // Remove from pendingWrites only if it is still this exact revision
    const queued = this.pendingWrites.get(questionId);
    if (queued && queued.revision === write.revision) {
      this.pendingWrites.delete(questionId);
    }

    const run = (async (): Promise<boolean> => {
      try {
        const result = await this.saveFn({
          attemptId: this.attemptId,
          questionId,
          selectedOptionId: write.optionId,
          clientRevision: write.revision,
        });

        // Only update revision/error state if no newer selection happened while in-flight
        const latestNow = this.latestRevisions.get(questionId) ?? 0;
        if (latestNow === write.revision) {
          if (!result.stale) {
            this.latestRevisions.set(
              questionId,
              Math.max(latestNow, result.response.revision)
            );
          }
          this.failedWrites.delete(questionId);
          if (this.failedWrites.size === 0) {
            this.lastErrorMessage = null;
          }
        }
        return true;
      } catch (err) {
        const latestNow = this.latestRevisions.get(questionId) ?? 0;
        if (latestNow === write.revision) {
          // Retain the failed write so retry or flush can resend it and submit stays blocked
          this.failedWrites.set(questionId, write);
          this.lastErrorMessage =
            err instanceof Error
              ? err.message
              : 'Lỗi khi tự động lưu câu trả lời.';
        }
        return false;
      } finally {
        const active = this.inFlight.get(questionId);
        if (active && active.revision === write.revision) {
          this.inFlight.delete(questionId);
        }
        this.emit();
      }
    })();

    this.inFlight.set(questionId, { revision: write.revision, promise: run });
    this.emit();
    return run;
  }

  /**
   * Stops all debounce timers, awaits in-flight saves, and persists all pending and failed writes.
   * Returns ok=true ONLY when every latest selection has been confirmed saved.
   */
  public async flushAll(): Promise<FlushResult> {
    // 1. Clear all pending debounce timers immediately
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();

    // 2. Drain in a loop in case the user changed an answer while an earlier flush was running
    for (let pass = 0; pass < 5; pass += 1) {
      // Wait for currently running in-flight saves first
      const activePromises = Array.from(this.inFlight.values()).map(
        (item) => item.promise
      );
      if (activePromises.length > 0) {
        await Promise.all(activePromises);
      }

      // Collect all pending writes AND previously failed writes (using latest revision per question)
      const toSend = new Map<string, PendingWrite>();
      for (const [qid, write] of this.failedWrites.entries()) {
        toSend.set(qid, write);
      }
      for (const [qid, write] of this.pendingWrites.entries()) {
        const existing = toSend.get(qid);
        if (!existing || write.revision >= existing.revision) {
          toSend.set(qid, write);
        }
      }

      if (toSend.size === 0) {
        break;
      }

      // Clear failed flags temporarily while retrying; executeSave re-adds on failure
      for (const qid of toSend.keys()) {
        this.failedWrites.delete(qid);
      }

      const outcomes = await Promise.all(
        Array.from(toSend.entries()).map(([qid, write]) =>
          this.executeSave(qid, write)
        )
      );

      // If any save failed during this pass, stop retrying automatically and report failure
      if (outcomes.some((ok) => !ok) || this.failedWrites.size > 0) {
        break;
      }
    }

    const snapshot = this.getSnapshot();
    const ok =
      snapshot.failedQuestionIds.length === 0 && snapshot.pendingCount === 0;

    return {
      ok,
      failedQuestionIds: snapshot.failedQuestionIds,
      errorMessage: ok
        ? null
        : snapshot.errorMessage ??
          'Một số câu trả lời chưa được lưu thành công. Vui lòng thử lưu lại trước khi nộp bài.',
    };
  }

  /**
   * Immediately flushes any pending or failed write for a single question (e.g. when navigating
   * to another question) without touching unrelated questions' debounce timers or issuing extra
   * writes if this question is already clean.
   */
  public async flushQuestion(questionId: string): Promise<boolean> {
    const timer = this.timers.get(questionId);
    if (timer) {
      clearTimeout(timer);
      this.timers.delete(questionId);
    }

    for (let pass = 0; pass < 5; pass += 1) {
      const active = this.inFlight.get(questionId);
      if (active) {
        await active.promise;
      }

      const failed = this.failedWrites.get(questionId);
      const pending = this.pendingWrites.get(questionId);
      const toSend =
        pending && (!failed || pending.revision >= failed.revision)
          ? pending
          : failed;

      if (!toSend) {
        return true;
      }

      this.failedWrites.delete(questionId);
      const ok = await this.executeSave(questionId, toSend);
      if (!ok || this.failedWrites.has(questionId)) {
        return false;
      }
    }

    return (
      !this.pendingWrites.has(questionId) &&
      !this.inFlight.has(questionId) &&
      !this.failedWrites.has(questionId)
    );
  }

  /**
   * Stops accepting new writes, silences UI state callbacks, and flushes any unsaved
   * pending writes so navigating away from the attempt view does not silently drop answers.
   */
  public flushAndDispose(): Promise<FlushResult> {
    this.disposed = true;
    return this.flushAll();
  }

  public dispose(): void {
    this.disposed = true;
    for (const timer of this.timers.values()) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }
}
