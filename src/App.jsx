import React, { useEffect, useState } from 'react';
import CustomerStorefront from './components/CustomerStorefront.jsx';
import AdminLogin from './components/AdminLogin.jsx';
import AdminDashboard from './components/AdminDashboard.jsx';
import { apiRequest } from './api.js';

export default function App() {
  const [path, setPath] = useState(() => window.location.pathname);
  const [owner, setOwner] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);

  function navigate(nextPath) {
    window.history.pushState({}, '', nextPath);
    setPath(nextPath);
  }

  useEffect(() => {
    const onPop = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (path.startsWith('/admin')) {
      setCheckingAuth(true);
      apiRequest('/api/auth/session')
        .then((res) => {
          setOwner(res.authenticated ? res.owner : null);
          setCheckingAuth(false);
        })
        .catch(() => {
          setOwner(null);
          setCheckingAuth(false);
        });
    } else {
      setCheckingAuth(false);
    }
  }, [path]);

  if (path.startsWith('/admin')) {
    if (checkingAuth) {
      return <div className="min-h-screen flex items-center justify-center bg-slate-950 text-white text-sm">Verifying owner session...</div>;
    }
    if (!owner) {
      return (
        <AdminLogin
          onSuccess={(authedOwner) => {
            setOwner(authedOwner);
            navigate('/admin');
          }}
          onNavigateStore={() => navigate('/')}
        />
      );
    }
    return (
      <AdminDashboard
        owner={owner}
        onNavigateStore={() => navigate('/')}
        onLogout={async () => {
          await apiRequest('/api/auth/logout', { method: 'POST' });
          setOwner(null);
          navigate('/admin/login');
        }}
      />
    );
  }

  return <CustomerStorefront />;
}
