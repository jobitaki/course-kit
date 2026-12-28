// The sound at a change of stage: two soft notes, made here and not loaded.
// A browser lets a page sound only after the student has touched it, so
// `allowSound` is called from a tap or a key press, and before the first one
// `chime` says nothing.
let sound: AudioContext | null = null;

export function allowSound(): void {
  try {
    sound ??= new AudioContext();
    if (sound.state !== "running") void sound.resume().catch(() => {});
  } catch {
    // No sound in this browser: the message on the page is enough.
  }
}

/** `up` for the end of a break, down for the end of a study stage. */
export function chime(up: boolean): void {
  if (!sound) return;
  try {
    // An iPad stops the sound of a page that was away.
    if (sound.state !== "running") void sound.resume().catch(() => {});
    const from = sound.currentTime + 0.05;
    (up ? [523.25, 659.25] : [659.25, 523.25]).forEach((pitch, i) => {
      const note = sound!.createOscillator();
      const loud = sound!.createGain();
      const at = from + i * 0.35;
      note.type = "sine";
      note.frequency.value = pitch;
      loud.gain.setValueAtTime(0, at);
      loud.gain.linearRampToValueAtTime(0.09, at + 0.04);
      loud.gain.exponentialRampToValueAtTime(0.0005, at + 1.1);
      note.connect(loud).connect(sound!.destination);
      note.start(at);
      note.stop(at + 1.2);
    });
  } catch {
    // As above.
  }
}
