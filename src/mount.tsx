import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { CrashScreen } from './ui/crash';

export const mount = (page: ReactNode) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <CrashScreen>{page}</CrashScreen>
    </StrictMode>
  );
