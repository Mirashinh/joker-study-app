import { Component, type ReactNode } from "react";
import { Button, Notice } from "../ui";

/** A crashing screen does not take the rest of the app down. */
export class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page">
        <Notice kind="error" action={<Button small look="dark" onClick={() => this.setState({ error: null })}>Try again</Button>}>
          This screen ran into a problem: {this.state.error.message}
        </Notice>
      </div>
    );
  }
}
