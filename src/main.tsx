import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App, createAppRouter } from '@/app/App';
import '@/styles/globals.css';

const container = document.getElementById('root');

if (!container) {
  throw new Error('The application root is missing.');
}

createRoot(container).render(
  <StrictMode>
    <App router={createAppRouter()} />
  </StrictMode>,
);
