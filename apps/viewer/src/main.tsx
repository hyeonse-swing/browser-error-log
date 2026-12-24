import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

// Keep local file controls out of frames even on mirrors without HTTP headers.
if (import.meta.env.MODE === 'archive' && window.self !== window.top) {
  document.getElementById('root')!.textContent = 'Open the archive viewer in its own tab.';
} else {
  createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
