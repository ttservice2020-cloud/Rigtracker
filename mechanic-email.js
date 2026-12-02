const mechanicEmail = (() => {
  const dialog = document.getElementById('mechanicEmailDialog');
  const form = dialog.querySelector('form');
  const recipient = form.elements.recipient;
  const title = document.getElementById('mechanicEmailTitle');
  const status = document.getElementById('mechanicEmailStatus');
  const share = document.getElementById('mechanicEmailShare');
  const copy = document.getElementById('mechanicEmailCopy');
  const download = document.getElementById('mechanicEmailDownload');
  const compose = document.getElementById('mechanicEmailCompose');
  let draft;

  function current() {
    return dialog.open && draft?.file && draft.user === currentUser ? draft : null;
  }

  async function open({ label, email, subject, body, file }) {
    if (!currentUser || dialog.open) return;
    const request = draft = { user:currentUser, subject, body, file:null };
    title.textContent = label;
    recipient.value = email || '';
    share.hidden = copy.hidden = compose.hidden = true;
    share.disabled = download.disabled = compose.disabled = true;
    status.textContent = 'Preparing PDF…';
    dialog.showModal();
    try {
      request.file = typeof file === 'function' ? await file() : file;
      if (draft !== request || !current()) return;
      let canShare = false;
      try { canShare = Boolean(navigator.share && navigator.canShare?.({ files:[request.file] })); } catch {}
      share.hidden = share.disabled = !canShare;
      copy.hidden = !canShare;
      download.disabled = false;
      status.textContent = canShare
        ? 'Choose Mail in the share menu, then add the customer’s email address in Mail.'
        : 'Download the PDF first, then open an email draft and attach the file.';
    } catch {
      if (dialog.open && draft === request && request.user === currentUser) {
        status.textContent = 'Could not prepare the PDF. Close this window and try again.';
      }
    }
  }

  share.addEventListener('click', async () => {
    const request = current();
    if (!request || share.disabled) return;
    share.disabled = true;
    try {
      // Share only the file. Some mail targets discard attachments from mixed text and file shares.
      await navigator.share({ files:[request.file] });
    } catch (error) {
      if (current() === request && error.name !== 'AbortError') {
        status.textContent = 'Could not share the PDF. Download it, then open an email draft and attach it.';
      }
    } finally {
      if (current() === request) share.disabled = false;
    }
  });

  copy.addEventListener('click', async () => {
    const request = current();
    const email = recipient.value.trim();
    if (!request || !recipient.reportValidity()) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(email);
      if (current() === request) status.textContent = 'Email address copied. Choose Mail, then paste it into To.';
    } catch {
      if (current() !== request) return;
      recipient.focus();
      recipient.select();
      status.textContent = 'Copy the selected email address, then paste it into To in Mail.';
    }
  });

  download.addEventListener('click', () => {
    const request = current();
    if (!request) return;
    reportPdf.download(request.file);
    compose.hidden = compose.disabled = false;
    status.textContent = 'Open the email draft and attach ' + request.file.name + ' from Downloads.';
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const request = current();
    if (!request || compose.disabled || !form.reportValidity()) return;
    const link = document.createElement('a');
    link.href = 'mailto:' + encodeURIComponent(recipient.value.trim()) + '?subject=' + encodeURIComponent(request.subject)
      + '&body=' + encodeURIComponent(request.body);
    link.target = '_top';
    document.body.append(link);
    link.click();
    link.remove();
    status.textContent = 'Attach ' + request.file.name + ' in your email app, then send the draft.';
  });

  function close() {
    draft = undefined;
    if (dialog.open) dialog.close();
  }

  document.getElementById('mechanicEmailClose').addEventListener('click', close);
  dialog.addEventListener('cancel', close);
  return { open, close };
})();
