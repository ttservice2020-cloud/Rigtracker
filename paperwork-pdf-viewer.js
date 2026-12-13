const paperworkPdfViewer = (() => {
  'use strict';
  const assets = new URL('./vendor/pdfjs/', document.currentScript.src);
  let library;

  function loadLibrary() {
    library ??= import(new URL('pdf.min.mjs', assets).href).then(pdf => {
      pdf.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', assets).href;
      return pdf;
    }).catch(error => {
      library = undefined;
      throw error;
    });
    return library;
  }

  function open(blob, label) {
    const element = document.createElement('section');
    element.className = 'paperwork-pdf-viewer';
    element.setAttribute('aria-label', label);
    const controls = document.createElement('div');
    controls.className = 'paperwork-pdf-controls';
    controls.hidden = true;
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Opening PDF…';
    const pageArea = document.createElement('div');
    pageArea.className = 'paperwork-pdf-page';
    const button = (text, move) => {
      const control = document.createElement('button');
      control.type = 'button';
      control.className = 'outline';
      control.textContent = text;
      control.addEventListener('click', () => void paint(pageNumber + move));
      return control;
    };
    const previous = button('Previous page', -1);
    const next = button('Next page', 1);
    controls.append(previous, next);
    element.append(controls, status, pageArea);

    let loader;
    let documentPdf;
    let drawnPage;
    let rendering;
    let pageNumber = 0;
    let closed = false;
    let busy = false;

    async function paint(number) {
      if (closed || busy || number < 1 || number > documentPdf.numPages) return;
      busy = controls.hidden = previous.disabled = next.disabled = true;
      let page;
      try {
        page = await documentPdf.getPage(number);
        if (closed) return;
        const size = page.getViewport({scale:1});
        const viewport = page.getViewport({scale: Math.min(2, 1800 / Math.max(size.width, size.height))});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        canvas.setAttribute('role', 'img');
        canvas.setAttribute('aria-label', label + ', page ' + number);
        rendering = page.render({canvasContext:canvas.getContext('2d'), viewport});
        await rendering.promise;
        if (closed) return;
        pageNumber = number;
        if (drawnPage !== page) drawnPage?.cleanup();
        drawnPage = page;
        pageArea.replaceChildren(canvas);
        status.textContent = 'Page ' + number + ' of ' + documentPdf.numPages;
      } catch {
        if (!closed) status.textContent = 'This PDF page could not be displayed. Download the original to open it.';
      } finally {
        if (page !== drawnPage) page?.cleanup();
        rendering = undefined;
        busy = false;
        if (!closed && documentPdf.numPages > 1) {
          controls.hidden = false;
          previous.disabled = pageNumber <= 1;
          next.disabled = (pageNumber || 1) >= documentPdf.numPages;
        }
      }
    }

    async function start() {
      try {
        const [pdf, bytes] = await Promise.all([loadLibrary(), blob.arrayBuffer()]);
        if (closed) return;
        loader = pdf.getDocument({
          data:new Uint8Array(bytes),
          standardFontDataUrl:new URL('standard_fonts/', assets).href,
          isEvalSupported:false,
          enableXfa:false
        });
        documentPdf = await loader.promise;
        if (!closed) await paint(1);
      } catch {
        if (!closed) status.textContent = 'This PDF could not be displayed. Download the original to open it.';
      }
    }
    void start();

    function close() {
      if (closed) return;
      closed = true;
      rendering?.cancel();
      void loader?.destroy().catch(() => {});
    }

    return {element,close};
  }

  return {open};
})();
