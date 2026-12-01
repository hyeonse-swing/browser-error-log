import * as React from 'react';
import { formatEventReference, type BrowserErrorLogClient, type BrowserErrorLogReferenceClient, type CaptureExtra, type EventReference } from '@ihyeon/browser-error-log';

export interface ErrorBoundaryProps {
  client: BrowserErrorLogClient & Partial<Pick<BrowserErrorLogReferenceClient, 'captureExceptionWithReference'>>;
  /** Called when a reference-aware client admits this render error to its queue. */
  onCapture?: (reference: EventReference) => void;
  /** Retry a failed subtree when its route or resource identity changes. */
  resetKey?: React.Key;
  children: React.ReactNode;
  fallback?: React.ReactNode | ((error: Error, reset: () => void, reference?: EventReference, referenceText?: string) => React.ReactNode);
}

interface ErrorBoundaryState { error: Error | null; occurrence?: symbol; reference?: EventReference }

function normalizeError(error: unknown): Error {
  try {
    return error instanceof Error ? error : new Error(String(error));
  } catch {
    return new Error('Unknown render error');
  }
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: normalizeError(error), occurrence: Symbol(), reference: undefined };
  }

  componentDidUpdate(previous: ErrorBoundaryProps, previousState: ErrorBoundaryState): void {
    if (previousState.error && this.state.occurrence === previousState.occurrence &&
        !Object.is(previous.resetKey, this.props.resetKey)) this.resetOccurrence(previousState.occurrence);
  }

  private resetOccurrence(occurrence: symbol | undefined): void {
    this.setState(state => state.occurrence === occurrence
      ? { error: null, occurrence: undefined, reference: undefined }
      : null);
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    try {
      const { client, onCapture } = this.props;
      const extra: CaptureExtra = {
        type: 'react',
        componentStack: info.componentStack ?? undefined,
      };
      if ((onCapture || typeof this.props.fallback === 'function') && client.captureExceptionWithReference) {
        const reference = client.captureExceptionWithReference(error, extra);
        if (reference) {
          this.setState({ reference });
          onCapture?.(reference);
        }
      } else {
        client.captureException(error, extra);
      }
    } catch { /* a diagnostics hook must not replace the render error */ }
  }

  render(): React.ReactNode {
    const { error, occurrence, reference } = this.state;
    if (!error) return this.props.children;
    return typeof this.props.fallback === 'function'
      ? this.props.fallback(error, () => this.resetOccurrence(occurrence), reference, formatEventReference(reference))
      : (this.props.fallback ?? null);
  }
}
