import { Component, type ErrorInfo, type ReactNode } from "react";

/** Without this, one unexpected error would leave a blank page. */
export class Crash extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="notice">
        <h1>This screen stopped working</h1>
        <p>Your board is safe. Load the page again to carry on.</p>
        <button type="button" className="button solid" onClick={() => location.reload()}>Load again</button>
      </main>
    );
  }
}
