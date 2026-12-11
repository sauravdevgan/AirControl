import { lazy, Suspense, useEffect, useState } from 'react';
import WelcomePage from './components/WelcomePage';

const Workspace = lazy(() => import('./App'));

// Hash entry points also work when FastAPI serves the production build. Pairing
// remains inside the existing workspace; this is not an authentication gate.
export default function AppEntry() {
  const [workspace, setWorkspace] = useState(() => window.location.hash === '#workspace');
  useEffect(() => {
    const navigate = () => {
      setWorkspace(window.location.hash === '#workspace');
      window.scrollTo({ top: 0, behavior: 'instant' });
    };
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  useEffect(() => {
    document.title = workspace ? 'AirControl — Your workspace, in motion' : 'AirControl — A little movement. A whole new way.';
  }, [workspace]);

  return workspace ? <Suspense fallback={<div className="welcome-loading" role="status">Opening your workspace…</div>}><Workspace /></Suspense> : <WelcomePage />;
}
