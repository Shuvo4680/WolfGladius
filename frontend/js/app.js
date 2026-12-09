// Entry point: route table, guards, shell mounting.
import { route, setNotFound, start, navigate } from './router.js';
import { isAuthed, getUser, onSession } from './store.js';
import { setUnauthorizedHandler } from './api.js';
import { mountInShell, mountPublic, markActive, dropShell } from './components/shell.js';
import { can } from './utils/rbac.js';
import { html, setHtml } from './utils/html.js';
import { toast } from './components/ui.js';

import { loginPage, registerPage, oauthCallbackPage, forgotPasswordPage } from './pages/auth.js';
import { dashboardPage } from './pages/dashboard.js';
import { projectsPage } from './pages/projects.js';
import { overviewPage } from './pages/overview.js';
import { requirementsPage } from './pages/requirements.js';
import { testsPage } from './pages/tests.js';
import { rtmPage } from './pages/rtm.js';
import { riskPage } from './pages/risk.js';
import { readinessPage } from './pages/readiness.js';
import { reportsPage } from './pages/reports.js';
import { auditPage } from './pages/audit.js';
import { searchPage } from './pages/search.js';
import { usersPage } from './pages/users.js';

const root = document.getElementById('root');

route('/login', loginPage, { public: true, title: 'Sign in' });
route('/register', registerPage, { public: true, title: 'Create workspace' });
route('/forgot-password', forgotPasswordPage, { public: true, title: 'Forgot Password' });
route('/auth/callback', oauthCallbackPage, { public: true, title: 'Signing in' });
route('/dashboard', dashboardPage, { title: 'Dashboard' });
route('/projects', projectsPage, { title: 'Projects' });
route('/projects/:id', overviewPage, { title: 'Project' });
route('/projects/:id/requirements', requirementsPage, { title: 'Requirements' });
route('/projects/:id/tests', testsPage, { title: 'Test cases' });
route('/projects/:id/rtm', rtmPage, { title: 'Traceability' });
route('/projects/:id/risk', riskPage, { title: 'Risk & execution' });
route('/projects/:id/readiness', readinessPage, { title: 'Readiness' });
route('/projects/:id/reports', reportsPage, { title: 'Reports' });
route('/audit', auditPage, { title: 'Audit log', perm: 'audit.view' });
route('/search', searchPage, { title: 'Search' });
route('/users', usersPage, { title: 'Users & roles', perm: 'users.manage' });
setNotFound((view) => setHtml(view, html`<div class="state state-empty"><h2>Page not found</h2><p>That address does not exist.</p><a class="btn btn-primary" href="#/dashboard">Go to dashboard</a></div>`));

setUnauthorizedHandler(() => { dropShell(); toast('Your session expired. Please sign in again.', 'error'); navigate('/login'); });
onSession((u) => { if (!u) dropShell(); });

start({
  guard(opts, path) {
    const authed = isAuthed();
    if (opts.public) return authed ? '/dashboard' : null;
    if (!authed) return `/login`;
    if (path === '/' || path === '') return '/dashboard';
    return null;
  },
  mount(view, opts, ctx) {
    document.title = `${opts.title || 'WolfGladius'} · WolfGladius`;
    if (opts.public) { mountPublic(root, view); return; }
    if (opts.perm && !can(getUser().role, opts.perm)) {
      mountInShell(root, view);
      setHtml(view, html`<div class="state state-error" role="alert"><h2>Access denied</h2><p>Your role (${getUser().role}) cannot open this page.</p><a class="btn btn-primary" href="#/dashboard">Back to dashboard</a></div>`);
      ctx.denied = true; return;
    }
    mountInShell(root, view);
  },
  onChange(path) { markActive(path); },
}).catch((e) => { root.textContent = `Failed to start: ${e.message}`; });
