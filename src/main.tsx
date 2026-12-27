import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const rootEl = document.getElementById('root')!;

const showStartupError = (message: string) => {
  if (rootEl.childElementCount > 0) return;
  const box = document.createElement('div');
  box.className = 'min-h-screen flex items-center justify-center p-6 bg-slate-50 text-slate-900 font-sans';
  const card = document.createElement('div');
  card.className = 'max-w-md w-full bg-white border border-rose-200 rounded-xl p-5 shadow-sm space-y-2';
  const title = document.createElement('h1');
  title.className = 'text-base font-semibold text-rose-700';
  title.textContent = 'No se pudo cargar la aplicación';
  const detail = document.createElement('p');
  detail.className = 'text-xs text-slate-600 break-words';
  detail.textContent = message;
  card.append(title, detail);
  box.append(card);
  rootEl.append(box);
};

window.addEventListener('error', (event) => {
  showStartupError(event.message || 'Error inesperado al iniciar.');
});
window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason instanceof Error ? event.reason.message : String(event.reason ?? 'Error inesperado al iniciar.');
  showStartupError(reason);
});

createRoot(rootEl).render(<App />);

