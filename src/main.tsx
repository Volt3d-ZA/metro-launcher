import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import MetroOverlay from './MetroOverlay'
import './styles.css'

const overlayWindow = new URLSearchParams(window.location.search).get('overlay') === '1'
if (overlayWindow) document.documentElement.classList.add('is-overlay-window')

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>{overlayWindow ? <MetroOverlay /> : <App />}</React.StrictMode>,
)
