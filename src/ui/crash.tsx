import { Component, type ReactNode } from 'react';
import { errorDetail, type ErrorDetail } from '../errors';
import { WORDS } from '../i18n';
import { initialLocale, pathFor } from '../i18n/locale';

/** Without a boundary, React removes the whole page when a component throws. */
export class CrashScreen extends Component<{ children: ReactNode }, { error: ErrorDetail | null }> {
  state: { error: ErrorDetail | null } = { error: null };

  static getDerivedStateFromError(err: unknown) {
    return { error: errorDetail(err) };
  }

  /** The app has drawn, so src/bootGuard.js may repair a later failure again. Storage throws when site data is blocked. */
  componentDidMount() {
    try {
      sessionStorage.removeItem('boot-retry');
    } catch {}
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const locale = initialLocale();
    const { m } = WORDS[locale];
    return (
      <div className="fatal" role="alert">
        <p>{m.crashed(m.error(error, String))}</p>
        <button onClick={() => location.reload()}>{m.reload}</button>
        {/* Drops the plan in the address bar, in case that is what fails. */}
        <a href={pathFor(locale)}>{m.startOver}</a>
      </div>
    );
  }
}
