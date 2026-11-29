// Tracks source, parameter, quality, and compiled-model revisions so geometry export
// is only allowed when the compiled mesh matches the current project state.

export class BuildRevisionTracker {
  private sourceRev = 0;
  private paramRev = 0;
  private quality = 'normal';
  private compiledRev: string | null = null;

  /** Current project revision key combining source, parameters, and quality. */
  current(): string {
    return `${this.sourceRev}:${this.paramRev}:${this.quality}`;
  }

  /** Last successfully compiled revision key, or null if none / invalidated. */
  compiled(): string | null {
    return this.compiledRev;
  }

  /** Call whenever source files, project selection, or assets change. */
  bumpSource(): void {
    this.sourceRev++;
  }

  /** Call whenever parameter overrides are edited or reset. */
  bumpParams(): void {
    this.paramRev++;
  }

  /** Call whenever mesh quality changes. */
  setQuality(quality: string): void {
    this.quality = quality;
  }

  /** Call when a new build starts or fails, immediately invalidating any previous compiled result. */
  invalidateCompiled(): void {
    this.compiledRev = null;
  }

  /** Call when a build succeeds for the given revision key. */
  markCompiled(revision: string): void {
    this.compiledRev = revision;
  }

  /** True only when a successful build exists for the exact current project revision. */
  isCurrent(): boolean {
    return this.compiledRev !== null && this.compiledRev === this.current();
  }
}

export type ViewportState = 'ready' | 'building' | 'stale' | 'failed';

export function deriveViewportState(opts: {
  busy: boolean;
  isCurrent: boolean;
  lastFailed: boolean;
}): ViewportState {
  if (opts.busy) return 'building';
  if (opts.isCurrent) return 'ready';
  if (opts.lastFailed) return 'failed';
  return 'stale';
}
