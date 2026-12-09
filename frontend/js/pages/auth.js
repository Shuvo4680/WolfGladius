
// WolfGladius Authentication: Login, Registration, OAuth and Password Reset OTP.

import { html, setHtml } from '../utils/html.js';
import {
  field, showErrors, formValues, busy, on,
  icon, loadingState, toast
} from '../components/ui.js';
import { get, post, ApiError, isMock } from '../api.js';
import { setSession } from '../store.js';
import { navigate } from '../router.js';
import {
  collect, validateEmail, validatePassword,
  validateRequired, validateMatch
} from '../utils/validators.js';

const sidePanel = html`
  <aside class="auth-side" aria-hidden="true">
    <h1>WolfGladius</h1>
    <p>One workspace for requirements, tests, risk and signed quality evidence.</p>
    <ul>
      <li>Manual test cases with review and execution history</li>
      <li>Requirement → test traceability and coverage gaps</li>
      <li>Requirement coverage and evidence-based readiness</li>
      <li>Tamper-evident, verifiable reports</li>
    </ul>
  </aside>
`;

function oauthButtons(providers) {
  if (!providers?.length) return '';

  return html`
    <div class="divider">or continue with</div>
    <div class="actions">
      ${providers.map((p) => html`
        <button type="button" class="btn" data-oauth="${p}">
          ${p[0].toUpperCase() + p.slice(1)}
        </button>
      `)}
    </div>
  `;
}

function bindOAuth(view) {
  on(view, 'click', '[data-oauth]', (e, btn) => {
    if (isMock()) {
      toast('OAuth needs the Laravel backend (Socialite). It is disabled in demo mode.', 'info');
      return;
    }

    location.href =
      `${window.WOLF_CONFIG.API_BASE_URL}/auth/oauth/${encodeURIComponent(btn.dataset.oauth)}/redirect`;
  });
}

function passwordToggle(view) {
  view.querySelectorAll('input[name=password], input[name=confirm]')
    .forEach((i) => i.setAttribute('data-pw', ''));

  on(view, 'click', '[data-act=toggle-pw]', (e, btn) => {
    const inputs = view.querySelectorAll('input[data-pw]');
    const show = btn.getAttribute('aria-pressed') !== 'true';

    inputs.forEach((i) => {
      i.type = show ? 'text' : 'password';
    });

    btn.setAttribute('aria-pressed', String(show));
    btn.textContent = show ? 'Hide' : 'Show';
  });
}

function pwField(o) {
  return html`
    <div class="pw-wrap">
      ${field({ ...o, type: 'password' })}
      <button
        type="button"
        class="btn btn-sm"
        data-act="toggle-pw"
        aria-pressed="false"
        aria-label="Show password"
        style="top:1.9rem;transform:none"
      >Show</button>
    </div>
  `;
}

// LOGIN PAGE

export async function loginPage(view, ctx) {
  const demo = isMock();

  setHtml(view, html`
    <div class="auth">
      ${sidePanel}
      <main class="auth-main" id="main">
        <div class="auth-card card">
          <h1>Sign in</h1>
          <p class="muted">Welcome back. Use your workspace account.</p>

          <form novalidate id="login-form">
            <div class="form-error" role="alert" hidden></div>

            ${field({
              id: 'email',
              label: 'Email',
              type: 'email',
              required: true,
              autocomplete: 'username'
            })}

            ${pwField({
              id: 'password',
              label: 'Password',
              required: true,
              autocomplete: 'current-password'
            })}

            <button class="btn btn-primary btn-block" type="submit">
              Sign in
            </button>
          </form>

          <p class="small" style="text-align:right;margin-top:.45rem">
            <a href="#/forgot-password">Forgot password?</a>
          </p>

          ${oauthButtons(window.WOLF_CONFIG?.OAUTH_PROVIDERS)}

          <p class="small" style="margin-top:1rem">
            New here? <a href="#/register">Create a workspace</a>
          </p>

          ${demo ? html`
            <div class="demo-box">
              <b>Demo accounts</b> (mock data, password <code>Demo@1234</code>)<br>
              <button type="button" class="btn btn-sm" data-demo="admin@demo.test">Admin</button>
              <button type="button" class="btn btn-sm" data-demo="qa@demo.test">QA</button>
              <button type="button" class="btn btn-sm" data-demo="viewer@demo.test">Viewer</button>
              <button type="button" class="btn btn-sm" data-demo="other@demo.test">Other tenant</button>
            </div>
          ` : ''}
        </div>
      </main>
    </div>
  `);

  const form = view.querySelector('#login-form');

  bindOAuth(view);
  passwordToggle(view);

  on(view, 'click', '[data-demo]', (e, b) => {
    form.email.value = b.dataset.demo;
    form.password.value = 'Demo@1234';
    form.requestSubmit();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const v = formValues(form);

    const result = collect({
      email: validateEmail(v.email),
      password: v.password ? '' : 'Password is required.'
    });

    showErrors(form, result.errors);
    if (!result.ok) return;

    await busy(form.querySelector('button[type=submit]'), async () => {
      try {
        const r = await post(
          '/auth/login',
          { email: v.email.trim(), password: v.password },
          { auth: false }
        );

        setSession(r.token, r.user);

        const next =
          ctx.query.next &&
          ctx.query.next.startsWith('/') &&
          !ctx.query.next.startsWith('//')
            ? ctx.query.next
            : '/dashboard';

        navigate(next);
      } catch (err) {
        const hasFields =
          err instanceof ApiError &&
          err.status === 422 &&
          Object.keys(err.errors).length > 0;

        showErrors(
          form,
          hasFields ? err.errors : { _: err.message }
        );
      }
    });
  });

  form.email.focus();
}

// REGISTRATION PAGE

export async function registerPage(view) {
  setHtml(view, html`
    <div class="auth">
      ${sidePanel}
      <main class="auth-main" id="main">
        <div class="auth-card card">
          <h1>Create your workspace</h1>
          <p class="muted">You become the Admin of a new, private workspace.</p>

          <form novalidate id="reg-form">
            <div class="form-error" role="alert" hidden></div>

            ${field({
              id: 'organization',
              label: 'Organisation name',
              required: true,
              autocomplete: 'organization'
            })}

            ${field({
              id: 'name',
              label: 'Your name',
              required: true,
              autocomplete: 'name'
            })}

            ${field({
              id: 'email',
              label: 'Work email',
              type: 'email',
              required: true,
              autocomplete: 'email'
            })}

            ${pwField({
              id: 'password',
              label: 'Password',
              required: true,
              autocomplete: 'new-password',
              hint: 'At least 8 characters with upper-case, lower-case and a number.'
            })}

            ${field({
              id: 'confirm',
              label: 'Confirm password',
              type: 'password',
              required: true,
              autocomplete: 'new-password'
            })}

            <button class="btn btn-primary btn-block" type="submit">
              Create workspace
            </button>
          </form>

          ${oauthButtons(window.WOLF_CONFIG?.OAUTH_PROVIDERS)}

          <p class="small" style="margin-top:1rem">
            Already have an account? <a href="#/login">Sign in</a>
          </p>
        </div>
      </main>
    </div>
  `);

  const form = view.querySelector('#reg-form');

  bindOAuth(view);
  passwordToggle(view);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    const v = formValues(form);

    const result = collect({
      organization: validateRequired(
        'Organisation name', v.organization, { min: 2, max: 100 }
      ),
      name: validateRequired(
        'Name', v.name, { min: 2, max: 100 }
      ),
      email: validateEmail(v.email),
      password: validatePassword(v.password),
      confirm: validateMatch(
        v.password, v.confirm, 'Passwords do not match.'
      )
    });

    showErrors(form, result.errors);
    if (!result.ok) return;

    await busy(form.querySelector('button[type=submit]'), async () => {
      try {
        const r = await post('/auth/register', {
          organization: v.organization.trim(),
          name: v.name.trim(),
          email: v.email.trim(),
          password: v.password,
          password_confirmation: v.confirm
        }, { auth: false });

        setSession(r.token, r.user);
        toast('Workspace created. Welcome!', 'success');
        navigate('/dashboard');
      } catch (err) {
        showErrors(
          form,
          err.status === 422 && Object.keys(err.errors).length
            ? err.errors
            : { _: err.message }
        );
      }
    });
  });

  form.organization.focus();
}

// FORGOT PASSWORD + OTP VERIFICATION + NEW PASSWORD

export async function forgotPasswordPage(view) {
  let email = '';
  let resetToken = '';

  // STEP 1: Request OTP

  function renderEmail() {
    setHtml(view, html`
      <div class="auth">
        <main class="auth-main">
          <div class="auth-card card">
            <h1>Forgot Password</h1>
            <p class="muted">Enter your registered email address.</p>

            <form id="forgot-form" novalidate>
              <div class="form-error" role="alert" hidden></div>

              ${field({
                id: 'email',
                label: 'Registered Email',
                type: 'email',
                required: true,
                autocomplete: 'email'
              })}

              <button class="btn btn-primary btn-block" type="submit">
                Send OTP
              </button>
            </form>

            <p class="small">
              <a href="#/login">Back to Login</a>
            </p>
          </div>
        </main>
      </div>
    `);

    const form = view.querySelector('#forgot-form');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const v = formValues(form);
      const result = collect({
        email: validateEmail(v.email)
      });

      showErrors(form, result.errors);
      if (!result.ok) return;

      email = v.email.trim().toLowerCase();

      await busy(form.querySelector('button[type=submit]'), async () => {
        try {
          await post(
            '/auth/forgot-password',
            { email },
            { auth: false }
          );

          renderOtp();
        } catch (err) {
          showErrors(
            form,
            err.status === 422 ? err.errors : { _: err.message }
          );
        }
      });
    });
  }

  // STEP 2: Verify OTP

  function renderOtp() {
    setHtml(view, html`
      <div class="auth">
        <main class="auth-main">
          <div class="auth-card card">
            <h1>Verify OTP</h1>
            <p class="muted">
              Enter the 6-digit OTP sent to ${email}.
            </p>

            <form id="otp-form" novalidate>
              <div class="form-error" role="alert" hidden></div>

              ${field({
                id: 'otp',
                label: '6-digit OTP',
                required: true,
                autocomplete: 'one-time-code'
              })}

              <button class="btn btn-primary btn-block" type="submit">
                Verify OTP
              </button>
            </form>

            <p class="small">
              <a href="#/login">Back to Login</a>
            </p>
          </div>
        </main>
      </div>
    `);

    const form = view.querySelector('#otp-form');

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const otp = String(formValues(form).otp || '').trim();

      if (!/^\d{6}$/.test(otp)) {
        showErrors(form, {
          otp: 'Enter a valid 6-digit OTP.'
        });
        return;
      }

      await busy(form.querySelector('button[type=submit]'), async () => {
        try {
          const result = await post(
            '/auth/verify-reset-otp',
            { email, otp },
            { auth: false }
          );

          resetToken = result.reset_token;

          renderNewPassword();
        } catch (err) {
          showErrors(
            form,
            err.status === 422 ? err.errors : { _: err.message }
          );
        }
      });
    });
  }

  // STEP 3: Set new password

  function renderNewPassword() {
    setHtml(view, html`
      <div class="auth">
        <main class="auth-main">
          <div class="auth-card card">
            <h1>Set New Password</h1>
            <p class="muted">Create your new account password.</p>

            <form id="new-password-form" novalidate>
              <div class="form-error" role="alert" hidden></div>

              ${pwField({
                id: 'password',
                label: 'New Password',
                required: true,
                autocomplete: 'new-password'
              })}

              ${pwField({
                id: 'confirm',
                label: 'Confirm Password',
                required: true,
                autocomplete: 'new-password'
              })}

              <button class="btn btn-primary btn-block" type="submit">
                Reset Password
              </button>
            </form>
          </div>
        </main>
      </div>
    `);

    const form = view.querySelector('#new-password-form');

    passwordToggle(view);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();

      const v = formValues(form);

      const result = collect({
        password: validatePassword(v.password),
        confirm: validateMatch(
          v.password,
          v.confirm,
          'Passwords do not match.'
        )
      });

      showErrors(form, result.errors);
      if (!result.ok) return;

      await busy(form.querySelector('button[type=submit]'), async () => {
        try {
          await post(
            '/auth/reset-password',
            {
              email,
              reset_token: resetToken,
              password: v.password,
              password_confirmation: v.confirm
            },
            { auth: false }
          );

          resetToken = '';

          toast(
            'Password reset successful. Please sign in.',
            'success'
          );

          navigate('/login');
        } catch (err) {
          showErrors(
            form,
            err.status === 422 ? err.errors : { _: err.message }
          );
        }
      });
    });
  }

  renderEmail();
}

// OAUTH CALLBACK PAGE

export async function oauthCallbackPage(view, ctx) {
  const fail = (msg) => setHtml(view, html`
    <div class="auth">
      <main class="auth-main" id="main">
        <div class="auth-card card">
          <div class="state state-error" role="alert">
            <h1>Sign-in failed</h1>
            <p>${msg}</p>
            <a class="btn btn-primary" href="#/login">Back to sign in</a>
          </div>
        </div>
      </main>
    </div>
  `);

  setHtml(view, html`
    <div class="auth">
      <main class="auth-main" id="main">
        <div class="auth-card card">
          <h1 class="sr-only">Signing in</h1>
          ${loadingState('Completing sign-in…')}
        </div>
      </main>
    </div>
  `);

  if (ctx.query.error) {
    fail('The sign-in provider did not approve the request. You can try again or use your email and password.');
    return;
  }

  try {
    const cookieMode =
      (window.WOLF_CONFIG?.AUTH_MODE || 'bearer') === 'cookie';

    let r;

    if (ctx.query.code) {
      r = await post(
        '/auth/oauth/exchange',
        { code: String(ctx.query.code).slice(0, 200) },
        { auth: false }
      );
    } else if (cookieMode) {
      r = { user: await get('/auth/me', { auth: false }) };
    } else {
      fail('No sign-in code was received. Please start again from the sign-in page.');
      return;
    }

    setSession(r.token || null, r.user);

    toast(`Signed in as ${r.user.name}.`, 'success');

    navigate('/dashboard', { replace: true });
  } catch (err) {
    fail(
      err.status === 422 || err.status === 401
        ? 'That sign-in link is invalid or has expired. Please try again.'
        : err.message
    );
  }
}
