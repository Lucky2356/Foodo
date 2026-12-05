import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/global.css';
import './styles/shopping.css';
import './styles/cook.css';
import './styles/views.css';
import { App } from './App';
import { applyStoredTheme } from './lib/theme';

applyStoredTheme();

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
