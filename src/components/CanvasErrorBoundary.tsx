import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  hasError: boolean
  message: string
}

export class CanvasErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error.message || 'WebGL / 3D rendering error',
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[SpatialFlightDeck] 3D Canvas error:', error, info.componentStack)
  }

  handleRetry = () => {
    this.setState({ hasError: false, message: '' })
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="canvas-error-fallback" role="alert">
          <div className="canvas-error-card">
            <div className="fb-kicker">WEBGL RENDERER RECOVERY</div>
            <h2>3D Radar View Interrupted</h2>
            <p>{this.state.message}</p>
            <button type="button" className="xr-btn active-ar" onClick={this.handleRetry}>
              RELOAD 3D SCENE
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}
