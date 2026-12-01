const mechanicEmail = (() => {
  const dialog = document.getElementById('mechanicEmailDialog');
  const form = dialog.querySelector('form');
  const recipient = form.elements.recipient;
  const title = document.getElementById('mechanicEmailTitle');
  const status = document.getElementById('mechanicEmailStatus');
  const share = document.getElementById('mechanicEmailShare');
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
    share.hidden = download.disabled = compose.disabled = true;
    status.textContent = 'Preparing PDF…';
    dialog.showModal();
    try {
      request.file = typeof file === 'function' ? await file() : file;
      if (draft !== request || !current()) return;
      share.hidden = !(navigator.share && navigator.canShare?.({ files:[request.file] }));
      download.disabled = compose.disabled = false;
      status.textContent = share.hidden
        ? 'Download the PDF and attach it to the email draft before sending.'
        : 'Choose Mail under Share PDF to include the attachment, or download the PDF and attach it to an addressed draft.';
    } catch {
      if (dialog.open && draft === request && request.user === currentUser) {
        status.textContent = 'Could not prepare the PDF. Close this window and try again.';
      }
    }
  }

  share.addEventListener('click', async () => {
    const request = current();
    if (!request) return;
    try {
      await navigator.share({ title:request.subject, text:request.body, files:[request.file] });
    } catch (error) {
      if (current() === request && error.name !== 'AbortError') {
        status.textContent = 'Download the PDF and attach it to the email draft before sending.';
      }
    }
  });

  download.addEventListener('click', () => {
    const request = current();
    if (!request) return;
    reportPdf.download(request.file);
    status.textContent = 'Attach ' + request.file.name + ' to the email draft before sending.';
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    const request = current();
    if (!request || !form.reportValidity()) return;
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
