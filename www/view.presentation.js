window.openPresentationViewer = async (file, requestedPage, signal, setupFileActions, selectKeyword) => {
	const container = document.getElementById('document-pages');
	const thumbnails = document.getElementById('document-thumbnails');
	const status = document.getElementById('document-status');
	const input = document.getElementById('document-page-number');
	const previous = document.getElementById('document-previous');
	const next = document.getElementById('document-next');
	const fit = document.getElementById('document-fit-page');
	const toggle = document.getElementById('document-pages-toggle');
	const odp = /\.odp$/i.test(file.name) || file.type === 'application/vnd.oasis.opendocument.presentation';
	const slides = [];
	let width, height, presentation, frame, resourceUrl, resizeObserver;
	signal.addEventListener('abort', () => {
		resizeObserver?.disconnect();
		presentation?.dispose?.();
		frame?.remove();
		if (resourceUrl) URL.revokeObjectURL(resourceUrl);
	}, { once: true });
	status.textContent = (greekViewer ? 'Προετοιμασία διαφανειών…' : 'Preparing slides…');
	if (odp) {
		frame = document.createElement('iframe');
		frame.className = 'word-pagination-frame';
		frame.setAttribute('aria-hidden', 'true');
		await new Promise((resolve, reject) => {
			frame.onload = resolve;
			frame.onerror = () => reject(new Error('Could not load the ODP renderer.'));
			frame.src = 'odt-render.html';
			document.body.append(frame);
		});
		signal.throwIfAborted();
		const view = frame.contentWindow;
		const layout = frame.contentDocument;
		const canvas = new view.odf.OdfCanvas(layout.getElementById('odt-render'));
		resourceUrl = URL.createObjectURL(file);
		await new Promise((resolve, reject) => {
			view.addEventListener('error', event => reject(new Error(event.message)));
			canvas.addListener('statereadychange', resolve);
			new view.odf.OdfContainer(resourceUrl, loaded => {
				if (loaded.state === view.odf.OdfContainer.INVALID) reject(new Error('WebODF could not read this presentation.'));
				else if (loaded.state === view.odf.OdfContainer.DONE) canvas.setOdfContainer(loaded);
			});
		});
		await layout.fonts.ready;
		signal.throwIfAborted();
		const drawNS = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0';
		const officeNS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
		const source = layout.getElementsByTagNameNS(officeNS, 'presentation')[0];
		if (!source) throw new Error('The file contains no presentation.');
		const originals = Array.from(source.children).filter(node => node.namespaceURI === drawNS && node.localName === 'page');
		for (let index = 0; index < originals.length; index++) {
			canvas.showPage(index + 1);
			const page = originals[index];
			const bounds = page.getBoundingClientRect();
			if (!index) { width = bounds.width; height = bounds.height; }
			const host = document.createElement('div');
			const root = host.attachShadow({ mode: 'open' });
			for (const sheet of layout.styleSheets) {
				const style = document.createElement('style');
				style.textContent = Array.from(sheet.cssRules, rule => rule.cssText).join('\n');
				root.append(style);
			}
			const clone = layout.getElementById('odt-render').cloneNode(true);
			const clonedPresentation = clone.getElementsByTagNameNS(officeNS, 'presentation')[0];
			Array.from(clonedPresentation.children).filter(node => node.namespaceURI === drawNS && node.localName === 'page').forEach((node, number) => {
				if (number !== index) node.remove();
				else { node.style.setProperty('display', 'block', 'important'); node.style.margin = '0'; }
			});
			clone.style.cssText = `margin:0;padding:0;width:${width}px;height:${height}px;`;
			root.append(clone);
			slides.push(host);
		}
	} else {
		const { parse, renderSlideToSvg } = await import('./web-ppt.bundle.mjs');
		presentation = await parse(await file.arrayBuffer());
		signal.throwIfAborted();
		width = presentation.width;
		height = presentation.height;
		for (const [index, slide] of presentation.slides.entries()) {
			const host = document.createElement('div');
			host.innerHTML = renderSlideToSvg(presentation, slide, { textMode: 'html', idPrefix: `slide-${index}` });
			slides.push(host);
			status.textContent = (greekViewer ? `Προετοιμασία διαφανειών… ${index + 1} από ${presentation.slides.length}` : `Preparing slides… ${index + 1} of ${presentation.slides.length}`);
			await new Promise(resolve => setTimeout(resolve, 0));
			signal.throwIfAborted();
		}
	}
	if (!slides.length || !(width > 0 && height > 0)) throw new Error('The presentation has no renderable slides.');
	document.body.classList.add('document-viewer-presentation');
	document.getElementById('document-two-pages').hidden = true;
	document.getElementById('document-print').hidden = true;
	const stage = document.createElement('div');
	stage.className = 'presentation-stage';
	container.append(stage);
	let current = Math.min(requestedPage, slides.length), scale = 1, autoFit = true;
	for (const slide of slides) {
		slide.className = 'presentation-slide';
		slide.style.width = `${width}px`;
		slide.style.height = `${height}px`;
	}
	function resize() {
		if (autoFit) scale = Math.max(0.01, Math.min(1, (container.clientWidth - 32) / width, (container.clientHeight - 32) / height));
		stage.style.width = `${width * scale}px`;
		stage.style.height = `${height * scale}px`;
		slides[current - 1].style.transform = `scale(${scale})`;
		fit.setAttribute('aria-pressed', String(autoFit));
		document.getElementById('document-zoom-level').textContent = `${Math.round(scale * 100)}%`;
	}
	function show(number) {
		if (!Number.isInteger(number) || number < 1 || number > slides.length) { input.value = current; return; }
		current = number;
		stage.replaceChildren(slides[number - 1]);
		input.value = number;
		previous.disabled = number === 1;
		next.disabled = number === slides.length;
		for (const [index, button] of Array.from(thumbnails.children).entries()) button.setAttribute('aria-current', String(index + 1 === number));
		viewerParameters.set('page', number);
		history.replaceState(null, '', '#' + viewerParameters);
		resize();
	}
	for (const [index, slide] of slides.entries()) {
		const button = document.createElement('button');
		button.className = 'document-thumbnail';
		button.type = 'button';
		button.setAttribute('aria-label', (greekViewer ? `Διαφάνεια ${index + 1}` : `Slide ${index + 1}`));
		const preview = document.createElement('span');
		preview.className = 'document-thumbnail-preview';
		preview.style.height = `${126 * height / width}px`;
		const clone = slide.cloneNode(true);
		if (slide.shadowRoot) clone.attachShadow({ mode: 'open' }).append(...Array.from(slide.shadowRoot.childNodes, node => node.cloneNode(true)));
		clone.inert = true;
		clone.style.transform = `scale(${126 / width})`;
		preview.append(clone);
		button.append(preview, String(index + 1));
		button.addEventListener('click', () => show(index + 1));
		thumbnails.append(button);
	}
	toggle.addEventListener('click', () => {
		thumbnails.hidden = !thumbnails.hidden;
		toggle.setAttribute('aria-expanded', String(!thumbnails.hidden));
		localStorage.setItem('document-viewer-thumbnails-open', String(!thumbnails.hidden));
	});
	if (localStorage.getItem('document-viewer-thumbnails-open') === 'true') toggle.click();
	input.max = slides.length;
	input.setAttribute('aria-label', (greekViewer ? 'Αριθμός διαφάνειας' : 'Slide number'));
	document.getElementById('document-page-total').textContent = slides.length;
	previous.addEventListener('click', () => show(current - 1));
	next.addEventListener('click', () => show(current + 1));
	document.getElementById('document-navigation').addEventListener('submit', event => { event.preventDefault(); show(input.valueAsNumber); });
	container.addEventListener('keydown', event => {
		if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
		event.preventDefault();
		show(current + (event.key === 'ArrowRight' ? 1 : -1));
	});
	for (const [id, factor] of [['document-zoom-out', 1 / 1.15], ['document-zoom-in', 1.15]]) {
		document.getElementById(id).addEventListener('click', () => { autoFit = false; scale = Math.max(0.05, Math.min(4, scale * factor)); resize(); });
	}
	fit.addEventListener('click', () => { autoFit = !autoFit; if (!autoFit) scale = 1; resize(); });
	setupFileActions(odp ? 'ODP' : presentation.source.toUpperCase(), [[(greekViewer ? 'Διαφάνειες' : 'Slides'), slides.length], [(greekViewer ? 'Διαστάσεις διαφάνειας' : 'Slide dimensions'), `${width} × ${height} px`]]);
	status.hidden = true;
	document.querySelector('.document-viewer-toolbar').hidden = false;
	show(current);
	resizeObserver = new ResizeObserver(resize);
	resizeObserver.observe(container);
	await document.fonts.ready;
	signal.throwIfAborted();
	selectKeyword(slides[current - 1].shadowRoot || slides[current - 1]);
};
