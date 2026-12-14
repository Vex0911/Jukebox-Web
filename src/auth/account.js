const SUPABASE_URL = 'https://ylojngijqmxudbfqhtll.supabase.co';
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_jAYWLkPbrOhKgRn27y8Cgg_IVxZLtGB';

export async function mountAccountPanel(root) {
  if (!root) return;

  let createClient;
  try {
    ({ createClient } = await import('https://esm.sh/@supabase/supabase-js@2.117.1'));
  } catch (error) {
    root.textContent = 'Account service could not load. Your local song library is still available.';
    console.error('Jukebox account module failed to load:', error);
    return;
  }
  const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
  });

  root.innerHTML = `
    <section class="account-card" aria-label="Jukebox account">
      <div class="account-heading">
        <strong id="account-title">Jukebox account</strong>
        <span id="account-state" class="account-state">Not signed in</span>
      </div>
      <div id="account-guest">
        <div class="account-tabs" role="group" aria-label="Account action">
          <button class="btn btn-primary" id="account-show-signup" type="button" aria-pressed="true">Create account</button>
          <button class="btn btn-ghost" id="account-show-login" type="button" aria-pressed="false">Log in</button>
        </div>
        <form id="account-form" class="account-form" novalidate>
          <label class="field">
            <span class="field-label">Email</span>
            <input id="account-email" type="email" autocomplete="email" required maxlength="254" placeholder="you@example.com">
          </label>
          <label class="field">
            <span class="field-label">Password</span>
            <input id="account-password" type="password" autocomplete="new-password" required minlength="8" maxlength="72" placeholder="At least 8 characters">
          </label>
          <button id="account-submit" class="btn btn-primary wide" type="submit">Create account</button>
        </form>
      </div>
      <div id="account-member" hidden>
        <p id="account-email-label" class="account-email"></p>
        <button id="account-signout" class="btn btn-ghost" type="button">Log out</button>
      </div>
      <p id="account-message" class="account-message" role="status" aria-live="polite"></p>
    </section>
  `;

  const $ = (id) => root.querySelector('#' + id);
  let mode = 'signup';
  let busy = false;

  function message(text, kind = '') {
    const el = $('account-message');
    el.textContent = text;
    el.dataset.kind = kind;
  }

  function setBusy(value) {
    busy = value;
    $('account-submit').disabled = value;
    $('account-signout').disabled = value;
    $('account-show-signup').disabled = value;
    $('account-show-login').disabled = value;
    $('account-submit').textContent = value
      ? 'Please wait…'
      : mode === 'signup' ? 'Create account' : 'Log in';
  }

  function setMode(next) {
    mode = next;
    $('account-show-signup').classList.toggle('btn-primary', mode === 'signup');
    $('account-show-signup').classList.toggle('btn-ghost', mode !== 'signup');
    $('account-show-login').classList.toggle('btn-primary', mode === 'login');
    $('account-show-login').classList.toggle('btn-ghost', mode !== 'login');
    $('account-show-signup').setAttribute('aria-pressed', String(mode === 'signup'));
    $('account-show-login').setAttribute('aria-pressed', String(mode === 'login'));
    $('account-password').autocomplete = mode === 'signup' ? 'new-password' : 'current-password';
    message('');
    setBusy(false);
  }

  function showUser(user) {
    const signedIn = Boolean(user);
    $('account-guest').hidden = signedIn;
    $('account-member').hidden = !signedIn;
    $('account-state').textContent = signedIn ? 'Signed in' : 'Not signed in';
    $('account-email-label').textContent = user?.email ?? '';
    if (signedIn) message('Your account is connected. Shared song uploads will be available here once that feature is added.', 'success');
  }

  $('account-show-signup').addEventListener('click', () => setMode('signup'));
  $('account-show-login').addEventListener('click', () => setMode('login'));

  $('account-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const email = $('account-email').value.trim();
    const password = $('account-password').value;
    if (!email || !password) return message('Enter your email and password.', 'error');
    if (password.length < 8) return message('Use a password with at least 8 characters.', 'error');

    setBusy(true);
    message(mode === 'signup' ? 'Creating your account…' : 'Logging in…');
    try {
      if (mode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            emailRedirectTo: window.location.origin + window.location.pathname,
          },
        });
        if (error) throw error;
        if (data.session) {
          message('Account created and signed in.', 'success');
        } else {
          message('Account created. Check your email for the confirmation link, then return here to log in.', 'success');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
        message('Logged in successfully.', 'success');
      }
      $('account-password').value = '';
    } catch (error) {
      message(error?.message || 'Account request failed. Please try again.', 'error');
    } finally {
      setBusy(false);
    }
  });

  $('account-signout').addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      message('You are logged out.');
    } catch (error) {
      message(error?.message || 'Could not log out.', 'error');
    } finally {
      setBusy(false);
    }
  });

  const { data: { session }, error } = await supabase.auth.getSession();
  if (error) message(error.message, 'error');
  showUser(session?.user ?? null);
  supabase.auth.onAuthStateChange((_event, nextSession) => {
    showUser(nextSession?.user ?? null);
  });

  return supabase;
}
