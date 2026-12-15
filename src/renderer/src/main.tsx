import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { api } from './api';
import { installTauriApi } from './tauri-api';
import './styles.css';

installTauriApi();

function report(event: string, data: Record<string, string>): void {
  void api.logRenderer({ level: 'error', event, data }).catch(() => undefined);
}

window.addEventListener('error', (event) => {
  report('window.error', {
    message: String(event.message ?? 'unknown error').slice(0, 1500),
  });
});
window.addEventListener('unhandledrejection', (event) => {
  const reason: unknown = event.reason;
  const message =
    reason instanceof Error ? reason.message : String(reason ?? 'unknown');
  report('window.rejection', { message: message.slice(0, 1500) });
});

const root = document.getElementById('root');
if (!root) throw new Error('root element not found');

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
