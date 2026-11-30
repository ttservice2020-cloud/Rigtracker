const previewLab = (() => {
  const accessUrl = 'https://mrmhjbtfabkwcschlvyp.supabase.co/functions/v1/preview-profile-access';
  const previewUrl = 'https://mrmhjbtfabkwcschlvyp.supabase.co';
  const previewKey = 'sb_publishable_wAoWH3umEciJdpiAvGnGtA_RXFxJB7A';
  const frameId = new URLSearchParams(location.search).get('preview-frame');
  const isFrame = Boolean(frameId && window.parent !== window);
  const profiles = [
    { id: 'fleet-admin', label: 'Fleet Admin' },
    { id: 'driver', label: 'Driver' },
    { id: 'dispatcher', label: 'Dispatcher' }
  ];

  async function requestAccess(auth, input, signal) {
    const { data, error } = await auth.getSession();
    const token = data?.session?.access_token;
    if (error || !token) return null;
    const response = await fetch(accessUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      cache: 'no-store',
      signal
    });
    if (response.status === 401 || response.status === 403) return null;
    if (!response.ok) throw new Error('Preview Lab is unavailable.');
    return response.json();
  }

  async function hasAccess(auth, signal) {
    const result = await requestAccess(auth, { action: 'check' }, signal);
    return result?.allowed === true;
  }

  async function launchProfile(auth, profile, signal) {
    const result = await requestAccess(auth, { action: 'open', profile: profile.id }, signal);
    signal.throwIfAborted();
    if (!result?.tokenHash) throw new Error('Preview Lab access is required.');
    const id = crypto.randomUUID();
    const url = new URL('./', location.href);
    url.searchParams.set('preview-frame', id);
    if (profile.id === 'driver') url.searchParams.set('app', 'driver');
    const frame = document.createElement('iframe');
    frame.title = profile.label + ' Preview';
    frame.addEventListener('load', () => {
      if (!signal.aborted) frame.contentWindow.postMessage({
        kind: 'rigtracker-preview-session', id, tokenHash: result.tokenHash
      }, location.origin);
    }, { once: true });
    frame.src = url.href;
    return frame;
  }

  function connectPreview(supabase) {
    const client = supabase.createClient(previewUrl, previewKey, {
      auth: { persistSession: false, detectSessionInUrl: false }
    });
    const session = new Promise(resolve => {
      const timeout = setTimeout(() => {
        window.removeEventListener('message', receive);
        resolve(null);
      }, 15000);
      async function receive(event) {
        const message = event.data;
        if (event.origin !== location.origin || event.source !== window.parent ||
            message?.kind !== 'rigtracker-preview-session' || message.id !== frameId ||
            typeof message.tokenHash !== 'string') return;
        window.removeEventListener('message', receive);
        clearTimeout(timeout);
        try {
          const { data, error } = await client.auth.verifyOtp({ type: 'email', token_hash: message.tokenHash });
          resolve(error ? null : data.session);
        } catch {
          resolve(null);
        }
      }
      window.addEventListener('message', receive);
    });
    return { client, session };
  }

  function open(dialog, launchProfile) {
    const title = dialog.querySelector('[data-preview-title]');
    const grid = dialog.querySelector('[data-preview-grid]');
    const back = dialog.querySelector('[data-preview-back]');
    const close = dialog.querySelector('[data-preview-close]');
    const status = dialog.querySelector('[data-preview-status]');
    const screen = dialog.querySelector('[data-preview-screen]');
    let selection;

    function showGrid() {
      selection?.abort();
      selection = undefined;
      screen.replaceChildren();
      screen.hidden = true;
      back.hidden = true;
      grid.hidden = false;
      title.textContent = 'Preview Lab';
      status.textContent = '';
      grid.querySelector('button')?.focus();
    }

    grid.replaceChildren(...profiles.map(profile => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = profile.label;
      button.addEventListener('click', async () => {
        const request = new AbortController();
        selection = request;
        title.textContent = profile.label + ' Preview';
        grid.hidden = true;
        back.hidden = false;
        status.textContent = 'Opening ' + profile.label + '…';
        back.focus();
        try {
          const view = await launchProfile(profile, request.signal);
          if (request.signal.aborted) return;
          screen.replaceChildren(view);
          screen.hidden = false;
          status.textContent = '';
        } catch {
          if (request.signal.aborted) return;
          status.textContent = 'Could not open this profile. Return to the grid to retry.';
        }
      });
      return button;
    }));

    back.onclick = showGrid;
    close.onclick = () => dialog.close();
    dialog.addEventListener('close', showGrid, { once: true });
    dialog.showModal();
    showGrid();
  }

  return { hasAccess, launchProfile, connectPreview, isFrame, open };
})();
