import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import { CrashScreen } from './ui/crash';
import { FaqPage } from './ui/faq';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CrashScreen>
      <FaqPage />
    </CrashScreen>
  </StrictMode>
);
