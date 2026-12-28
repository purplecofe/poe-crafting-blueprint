import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { CrashScreen } from './ui/crash';
import { ItemsPage } from './ui/items';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashScreen>
      <ItemsPage />
    </CrashScreen>
  </StrictMode>
);
