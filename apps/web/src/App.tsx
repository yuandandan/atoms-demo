import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { SharePage } from './pages/SharePage';
import { StandalonePreviewPage } from './pages/StandalonePreviewPage';
import { WorkspacePage } from './pages/WorkspacePage';

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<WorkspacePage />} />
        <Route path="/project/:projectId" element={<WorkspacePage />} />
        <Route path="/share/:slug" element={<SharePage />} />
        <Route path="/preview/:projectId" element={<StandalonePreviewPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
