// When a lesson counts as opened. No React and no DOM here: the lesson view
// reports what the student does, and this decides.
//
//   opened: the student has done something in the lesson (a tap, a key, a
//           scroll), or has stayed on it for a few seconds. Merely loading
//           the page, or passing through, records nothing.
//
// Whether it is read, only the student says ("Mark as read"): opening,
// scrolling, answering and practising never do.
export const OPEN_DWELL_MS = 5000;

export class LessonWatch {
  private hasOpened = false;
  private openTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly on: { opened(): void },
    private readonly openMs = OPEN_DWELL_MS,
  ) {}

  /** The lesson is on screen. */
  start(): void {
    this.openTimer = setTimeout(() => this.interacted(), this.openMs);
  }

  /** The student tapped, typed or otherwise used the lesson. */
  interacted(): void {
    if (this.hasOpened) return;
    this.hasOpened = true;
    if (this.openTimer) clearTimeout(this.openTimer);
    this.openTimer = null;
    this.on.opened();
  }

  stop(): void {
    if (this.openTimer) clearTimeout(this.openTimer);
    this.openTimer = null;
    this.hasOpened = true; // nothing more is reported
  }
}
