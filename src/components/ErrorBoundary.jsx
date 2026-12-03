/**
 * ErrorBoundary.jsx — Top-level React error boundary.
 *
 * Catches render/lifecycle errors anywhere below it and shows a recoverable
 * fallback card instead of a blank screen. Wrapped around the whole app in
 * main.jsx.
 */
import { Component } from 'react';
import { Alert, Button, Container } from 'react-bootstrap';

/**
 * Class error boundary. React only supports boundaries via class components
 * with these lifecycle methods, so this cannot be a function component.
 */
export default class ErrorBoundary extends Component {
  state = { hasError: false };

  /**
   * Switch to the fallback UI when a descendant throws during render.
   * @returns {{ hasError: boolean }} Next state slice.
   */
  static getDerivedStateFromError() {
    return { hasError: true };
  }

  /**
   * Log the caught error for diagnostics.
   * @param {Error} error - Thrown error.
   * @param {{ componentStack: string }} errorInfo - React component stack.
   * @returns {void}
   */
  componentDidCatch(error, errorInfo) {
    // Surface the error in the console; the demo has no server to report to.
    console.error('OfficeFlow interface error:', error, errorInfo);
  }

  /** Clear the error state so the tree is re-rendered on the next click. */
  handleReset = () => this.setState({ hasError: false });

  render() {
    if (this.state.hasError) {
      return (
        <Container className="py-5">
          <Alert className="mx-auto" variant="danger" style={{ maxWidth: 560 }}>
            <Alert.Heading>Something went wrong</Alert.Heading>
            <p className="mb-3">The page could not be displayed. Try again or return to the dashboard.</p>
            <Button onClick={this.handleReset} variant="outline-danger">Try again</Button>{' '}
            <Button href="/dashboard" variant="danger">Go to dashboard</Button>
          </Alert>
        </Container>
      );
    }

    return this.props.children;
  }
}
