import { Component, type ReactNode } from "react";

/**
 * Keeps a fault in one part of the page (a view, a lesson block, an exercise
 * card, an exam question) from taking the whole page down. The part that
 * could not be drawn says so and offers to try again; everything around it
 * keeps working.
 */
export class PartBoundary extends Component<{ name: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown): void {
    // Kept out of console.error: the page's own tests treat every console error as a failure of the page, and this one is handled.
    console.warn(`A part of the page failed to show (${this.props.name}).`, error);
  }

  override render(): ReactNode {
    if (!this.state.failed)
      return (
        <>
          <Fault name={this.props.name} />
          {this.props.children}
        </>
      );
    return (
      <div className="part-failed" role="alert" data-part-failed={this.props.name}>
        <p>This part failed to show. The rest of the page still works.</p>
        <button type="button" className="btn btn-small" onClick={() => this.setState({ failed: false })}>
          Try again
        </button>
      </div>
    );
  }
}

/**
 * For the page's own tests only: a test names a part in `__courseFault` and
 * that part fails while drawing, which is the one way to see a boundary work
 * in a real browser. Nothing in the page ever sets it.
 */
function Fault({ name }: { name: string }): null {
  if ((globalThis as { __courseFault?: unknown }).__courseFault === name) throw new Error(`test fault in ${name}`);
  return null;
}
