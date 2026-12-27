import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';
import { getOwnerToken } from './lib/owner-token';

// Sync ownerToken cookie immediately on app startup for iframe/upload/WS auth
getOwnerToken();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
