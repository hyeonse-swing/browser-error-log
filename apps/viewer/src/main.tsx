import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// GitHub Pages cannot set frame-ancestors on the archive document.
if (import.meta.env.MODE === 'archive' && window.self !== window.top) {
  document.getElementById('root')!.textContent = 'Open the archive viewer in its own tab.';
} else {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
