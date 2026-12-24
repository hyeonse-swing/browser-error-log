'use client';

import * as React from 'react';
import { formatEventReference, redactLocalDiagnosticPaths, type BrowserErrorLogClient, type BrowserErrorLogReferenceClient, type CaptureExtra, type EventReference } from '@ihyeon/browser-error-log';

export interface ErrorBoundaryProps {
  client: BrowserErrorLogClient & Partial<Pick<BrowserErrorLogReferenceClient, 'captureExceptionWithReference'>>;
  /** Attach a React component stack with local paths redacted. Defaults to true. */
  captureComponentStack?: boolean;
  /** Called when a reference-aware client admits this render error to its queue. */
  onCapture?: (reference: EventReference) => void;
  /** Retry a failed subtree when its route or resource identity changes. */
  resetKey?: React.Key;
  children: React.ReactNode;
  fallback?: React.ReactNode | ((error: Error, reset: () => void, reference?: EventReference, referenceText?: string) => React.ReactNode);
  /** Show a built-in recovery view when the caller has not supplied a fallback. */
  useDefaultFallback?: boolean;
  fallbackLanguage?: 'en' | 'ko';
}

interface ErrorBoundaryState { error: Error | null; occurrence?: symbol; reference?: EventReference }

function normalizeError(error: unknown): Error {
  try {
    return error instanceof Error ? error : new Error(String(error));
  } catch {
    return new Error('Unknown render error');
  }
}

const fallbackCopy = {
  en: { message: 'This view could not be displayed.', retry: 'Try again', ref: 'Error reference',
    copy: 'Copy reference', copied: 'Reference copied.', manual: 'Copy the selected reference manually.' },
  ko: { message: '이 화면을 표시할 수 없습니다.', retry: '다시 시도', ref: '오류 참조',
    copy: '참조 복사', copied: '참조를 복사했습니다.', manual: '선택한 참조를 직접 복사하세요.' },
};

function RecoveryView({ retry, referenceText, language }: {
  retry: () => void; referenceText?: string; language: keyof typeof fallbackCopy;
}) {
  const copy = fallbackCopy[language];
  const input = React.useRef<HTMLInputElement>(null);
  const [status, setStatus] = React.useState<'copied' | 'manual'>();
  async function copyReference() {
    if (!referenceText) return;
    try {
      await navigator.clipboard.writeText(referenceText);
      setStatus('copied');
    } catch {
      input.current?.focus();
      input.current?.select();
      setStatus('manual');
    }
  }
  return <section>
    <p role="alert">{copy.message}</p>
    <button type="button" onClick={retry}>{copy.retry}</button>
    {referenceText && <>
      <label>{copy.ref}<input ref={input} readOnly value={referenceText} onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" onClick={() => void copyReference()}>{copy.copy}</button>
    </>}
    <p role="status">{status ? copy[status] : ''}</p>
  </section>;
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
      const { client, onCapture, captureComponentStack = true } = this.props;
      const extra: CaptureExtra = { type: 'react' };
      if (captureComponentStack && typeof info.componentStack === 'string') {
        // The SDK still needs the browser URL to verify generated frame locations.
        extra.componentStack = redactLocalDiagnosticPaths(info.componentStack).slice(0, 2048);
      }
      const { fallback, useDefaultFallback } = this.props;
      if ((onCapture || typeof fallback === 'function' || (fallback === undefined && useDefaultFallback)) && client.captureExceptionWithReference) {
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
    const { fallback, useDefaultFallback, fallbackLanguage = 'en' } = this.props;
    const retry = () => this.resetOccurrence(occurrence);
    if (typeof fallback === 'function') return fallback(error, retry, reference, formatEventReference(reference));
    if (fallback !== undefined || !useDefaultFallback) return fallback ?? null;
    return <RecoveryView retry={retry} referenceText={formatEventReference(reference)} language={fallbackLanguage} />;
  }
}
