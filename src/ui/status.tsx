import type { ReactNode } from 'react';
import blueprint from './blueprint.svg?raw';

/** The loading and error screen. The pages carry the same markup as #boot; the styles are in styles/status.css. */
export function StatusScreen({ state, title, note, children }: {
  state: 'loading' | 'slow' | 'failed';
  title: string;
  note?: string;
  /** Buttons and links; the first one is the main action. */
  children?: ReactNode;
}) {
  return (
    <div className="status" data-state={state}>
      <div dangerouslySetInnerHTML={{ __html: blueprint }} />
      <div className="status-text">
        <div role={state === 'failed' ? 'alert' : 'status'}>
          <p className="status-title">{title}</p>
          <p className="status-note">{note}</p>
        </div>
        <div className="status-acts">{children}</div>
      </div>
    </div>
  );
}
