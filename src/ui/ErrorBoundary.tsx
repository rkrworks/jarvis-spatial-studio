import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

/** React error boundary with clean CAD recovery screen (B24). */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Unexpected rendering error.' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[JARVIS ErrorBoundary]', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetStorage = () => {
    try {
      localStorage.removeItem('jarvis_spatial_workspaces_v1');
      localStorage.removeItem('jarvis_spatial_active_ws_v1');
    } catch {
      // ignore
    }
    window.location.reload();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100vw',
            height: '100vh',
            background: '#D9DDE1',
            color: '#1F262D',
            fontFamily: '"IBM Plex Sans", system-ui, sans-serif',
            padding: 24,
          }}
        >
          <div
            style={{
              maxWidth: 460,
              width: '100%',
              background: '#F3F4F5',
              border: '1px solid #BFC6CE',
              borderRadius: 6,
              padding: 24,
              boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
            }}
          >
            <h1 style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 600 }}>
              Workspace recovery
            </h1>
            <p style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.5, color: '#4A5560' }}>
              An unexpected error interrupted the 3D workspace. Your saved data has not been erased.
            </p>
            <pre
              style={{
                margin: '0 0 16px',
                padding: 10,
                background: '#FFFFFF',
                border: '1px solid #D1D5DB',
                borderRadius: 4,
                fontSize: 12,
                color: '#B3261E',
                whiteSpace: 'pre-wrap',
                wordBreak: 'break-word',
              }}
            >
              {this.state.message}
            </pre>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  padding: '8px 14px',
                  background: '#1668C5',
                  color: '#FFFFFF',
                  border: 0,
                  borderRadius: 4,
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Reload workspace
              </button>
              <button
                type="button"
                onClick={this.handleResetStorage}
                style={{
                  padding: '8px 14px',
                  background: '#FFFFFF',
                  color: '#1F262D',
                  border: '1px solid #BFC6CE',
                  borderRadius: 4,
                  fontSize: 13,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Reset local cache
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
