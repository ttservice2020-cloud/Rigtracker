const loadProcessingDetail = (() => {
  'use strict';
  let view;

  function node(tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.textContent = text;
    if (className) element.className = className;
    return element;
  }

  function button(text, action) {
    const control = node('button', text, 'outline');
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  function active(scope) {
    return view === scope && scope.dialog.open && scope.isCurrent();
  }

  function listDocuments(load, pro) {
    const result = [];
    const seen = new Set();
    const add = (bucket, path, label, name) => {
      if (typeof path !== 'string' || !path || seen.has(bucket + '/' + path)) return;
      seen.add(bucket + '/' + path);
      const extension = path.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase();
      result.push({ bucket,path,label,name:pro + '-' + name + (extension ? '.' + extension : ''),extension });
    };
    add(dispatchRateConfirmation.bucket, load.rate_confirmation, 'Rate Confirmation', 'Rate-Confirmation');
    for (const [index, file] of (load.paperwork ?? []).entries()) {
      const delivery = file.kind === 'delivery';
      const label = [delivery ? 'Proof of Delivery' : 'Signed BOL', file.bol, file.company].filter(Boolean).join(' · ');
      add('driver-load-documents', file.path, label, (delivery ? 'POD-' : 'BOL-') + (index + 1));
    }
    return result;
  }

  function fileType(file, blob) {
    return { pdf:'application/pdf', jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', webp:'image/webp',
      heic:'image/heic', heif:'image/heif' }[file.extension] || blob.type;
  }

  async function loadFile(scope, file) {
    const {data,error} = await scope.client.storage.from(file.bucket).download(file.path);
    if (error || !data?.size) throw new Error('Could not retrieve ' + file.label + '.');
    return new File([data], file.name, {type:fileType(file,data)});
  }

  function clearPreview(scope) {
    scope.previewRequest = null;
    scope.pdfPreview?.close();
    scope.pdfPreview = null;
    if (scope.previewUrl) URL.revokeObjectURL(scope.previewUrl);
    scope.previewUrl = null;
    scope.preview.replaceChildren();
  }

  async function showFile(scope, file) {
    if (!active(scope)) return;
    clearPreview(scope);
    const request = {};
    scope.previewRequest = request;
    const heading = node('h3', file.label);
    heading.tabIndex = -1;
    const status = node('p', 'Opening attachment…', 'muted');
    status.setAttribute('role', 'status');
    scope.preview.append(heading, status);
    heading.focus();
    try {
      const original = await loadFile(scope, file);
      if (!active(scope) || scope.previewRequest !== request) return;
      status.remove();
      scope.preview.append(button('Download original', () => {
        if (active(scope)) reportPdf.download(original);
      }));
      if (original.type === 'application/pdf') {
        scope.pdfPreview = paperworkPdfViewer.open(original, file.label);
        scope.preview.append(scope.pdfPreview.element);
      } else if (original.type.startsWith('image/')) {
        const image = node('img');
        image.alt = file.label;
        scope.previewUrl = URL.createObjectURL(original);
        image.src = scope.previewUrl;
        image.addEventListener('error', () => {
          image.replaceWith(node('p', 'This image format can be downloaded to view on your device.', 'muted'));
        }, {once:true});
        scope.preview.append(image);
      } else {
        scope.preview.append(node('p', 'Download this original attachment to view it.', 'muted'));
      }
    } catch (error) {
      if (active(scope) && scope.previewRequest === request) status.textContent = error.message;
    }
  }

  async function downloadFile(scope, file, control) {
    if (!active(scope) || control.disabled) return;
    control.disabled = true;
    scope.status.textContent = '';
    try {
      const original = await loadFile(scope, file);
      if (active(scope)) reportPdf.download(original);
    } catch (error) {
      if (active(scope)) scope.status.textContent = error.message;
    } finally {
      control.disabled = false;
    }
  }

  async function savePacket(scope, list, control) {
    if (!active(scope) || control.disabled) return;
    const selected = list.filter(entry => entry.input.checked);
    if (!selected.length) return;
    control.disabled = true;
    for (const {input} of list) input.disabled = true;
    try {
      const files = [];
      for (const [index, {file}] of selected.entries()) {
        scope.status.textContent = 'Opening attachment ' + (index + 1) + ' of ' + selected.length + '…';
        const original = await loadFile(scope, file);
        if (!active(scope)) return;
        files.push({...file,original,mime:original.type});
      }
      scope.status.textContent = 'Preparing PDF…';
      const first = files[0];
      const pdf = files.length === 1 && first.mime === 'application/pdf' ? first.original
        : new File([await driverPaperwork.buildPdf(files)], scope.pro + '-Paperwork.pdf', {type:'application/pdf'});
      if (!active(scope)) return;
      reportPdf.download(pdf);
      scope.status.textContent = 'PDF downloaded.';
    } catch (error) {
      if (active(scope)) scope.status.textContent = error.message || 'Could not prepare the PDF.';
    } finally {
      control.disabled = false;
      for (const {input} of list) input.disabled = false;
    }
  }

  function renderDetails(scope, details) {
    const facts = node('dl', '', 'processing-load-facts');
    for (const [label, value] of [
      ['Status', scope.load.paid_on ? 'Paid' : 'Unpaid'], ['Destination', scope.load.destination],
      ['Broker', scope.load.broker_name], ['Broker load number', scope.load.broker_load_number],
      ['Broker phone', scope.load.broker_phone], ['Broker email', scope.load.broker_email],
      ['Route number', details?.route_number], ['Pickup number', details?.pickup_number],
      ['Drivers', details?.drivers], ['Commodity', details?.commodity]
    ]) {
      if (value) facts.append(node('dt', label), node('dd', value));
    }
    scope.details.replaceChildren(facts);
    if (details?.stops?.length) {
      const stops = node('ol', '', 'processing-load-stops');
      for (const stop of details.stops) {
        const item = node('li');
        const place = [stop.city, stop.state, stop.zip].filter(Boolean).join(' ');
        const time = [stop.date, [stop.from, stop.to].filter(Boolean).join('–'), stop.zone].filter(Boolean).join(' · ');
        item.append(node('strong', [stop.kind === 'pickup' ? 'Pickup' : 'Delivery', stop.company].filter(Boolean).join(' · ')));
        if (stop.address || place) item.append(node('p', [stop.address, place].filter(Boolean).join(', ')));
        if (time) item.append(node('p', time, 'muted'));
        stops.append(item);
      }
      scope.details.append(node('h3', 'Stops'), stops);
    }
    if (!details) scope.details.append(node('p', 'Full route details are unavailable. You can still open the attached paperwork.', 'muted'));
  }

  function renderDocuments(scope, load) {
    const files = listDocuments(load, scope.pro);
    if (!files.length) {
      scope.documents.append(node('p', 'There are no attachments for this load.', 'muted'));
      return;
    }
    const group = node('fieldset', '', 'processing-attachments');
    group.append(node('legend', 'Select attachments for a PDF'));
    const rows = files.map(file => {
      const row = node('div', '', 'processing-attachment');
      const name = node('label');
      const input = node('input');
      input.type = 'checkbox';
      input.checked = true;
      name.append(input, document.createTextNode(file.label));
      const actions = node('div', '', 'dispatch-actions');
      const show = button('View', () => void showFile(scope, file));
      show.setAttribute('aria-label', 'View ' + file.label);
      const download = button('Download original', () => void downloadFile(scope, file, download));
      download.setAttribute('aria-label', 'Download original ' + file.label);
      actions.append(show, download);
      row.append(name,actions);
      group.append(row);
      return {file,input};
    });
    const save = button('Save selected as PDF', () => void savePacket(scope, rows, save));
    group.addEventListener('change', () => { save.disabled = !rows.some(row => row.input.checked); });
    scope.documents.append(group,save);
  }

  function reset() {
    const scope = view;
    if (!scope) return;
    view = null;
    clearPreview(scope);
    if (scope.dialog.open) scope.dialog.close();
    scope.dialog.remove();
  }

  async function open(load, pro, client, fleetId, isCurrent) {
    if (!isCurrent()) return;
    reset();
    const dialog = node('dialog', '', 'office-profile-dialog processing-load-dialog');
    dialog.setAttribute('aria-labelledby', 'processing-load-title');
    const heading = node('header', '', 'office-profile-heading');
    const title = node('h2', 'Load ' + pro);
    title.id = 'processing-load-title';
    heading.append(title, button('Close', reset));
    const details = node('section');
    const documents = node('section', '', 'processing-load-documents');
    documents.append(node('h3', 'Paperwork'));
    const status = node('p', 'Loading completed load…', 'muted');
    status.setAttribute('role', 'status');
    const preview = node('section', '', 'processing-attachment-preview');
    const scope = {dialog,details,documents,status,preview,load,pro,client,isCurrent};
    view = scope;
    dialog.append(heading,details,documents,status,preview);
    document.body.append(dialog);
    dialog.addEventListener('close', () => { if (view === scope) reset(); });
    dialog.showModal();
    try {
      const {data,error} = await client.rpc('fleet_load_processing_details', {target_fleet:fleetId,target_load:load.load_id});
      if (!active(scope)) return;
      if (error?.code === '42501' || error?.code === 'P0002') {
        status.textContent = 'This completed load is no longer available to this account.';
        return;
      }
      const result = error ? null : data;
      renderDetails(scope, result);
      renderDocuments(scope, result ? {...load,paperwork:result.paperwork} : load);
      status.textContent = '';
    } catch {
      if (!active(scope)) return;
      renderDetails(scope, null);
      renderDocuments(scope, load);
      status.textContent = '';
    }
  }

  return {open,reset};
})();
