window.openImageViewer = async function (file, signal, selectKeyword) {
	const viewport = document.getElementById('document-pages');
	const status = document.getElementById('document-status');
	document.body.classList.add('document-viewer-image');
	viewport.setAttribute('aria-label', (greekViewer ? 'Εικόνα' : 'Image'));
	const stage = document.createElement('div');
	stage.className = 'image-viewer-stage';
	const picture = new Image();
	picture.alt = file.name;
	picture.draggable = false;
	const url = URL.createObjectURL(file);
	signal.addEventListener('abort', () => URL.revokeObjectURL(url), { once: true });
	picture.src = url;
	await picture.decode();
	signal.throwIfAborted();
	stage.append(picture);
	viewport.replaceChildren(stage);
	stage.style.width = `${picture.naturalWidth}px`;
	stage.style.height = `${picture.naturalHeight}px`;
	picture.width = picture.naturalWidth;
	picture.height = picture.naturalHeight;

	const controls = document.querySelector('.document-viewer-toolbar');
	document.getElementById('document-pages-toggle').disabled = true;
	for (const id of ['document-previous', 'document-page-number', 'document-next']) document.getElementById(id).hidden = true;
	document.getElementById('document-page-total').parentElement.hidden = true;
	document.getElementById('document-two-pages').disabled = true;
	document.getElementById('document-actions').hidden = false;
	controls.hidden = false;
	document.getElementById('document-navigation').addEventListener('submit', event => event.preventDefault());
	for (const [id, action] of [['document-zoom-out', 'out'], ['document-zoom-in', 'in'], ['document-fit-page', 'fit'], ['document-print', 'print']]) {
		document.getElementById(id).dataset.action = action;
	}
	const fitButton = document.getElementById('document-fit-page');
	fitButton.title = (greekViewer ? 'Προσαρμογή στο παράθυρο' : 'Fit to window');
	fitButton.setAttribute('aria-label', (greekViewer ? 'Προσαρμογή στο παράθυρο' : 'Fit to window'));
	const properties = document.getElementById('document-properties');
	for (const [name, value] of [[(greekViewer ? 'Όνομα αρχείου' : 'Filename'), file.name], [(greekViewer ? 'Τύπος αρχείου' : 'Type'), file.type], [(greekViewer ? 'Διαστάσεις' : 'Dimensions'), `${picture.naturalWidth} × ${picture.naturalHeight} px`], [(greekViewer ? 'Μέγεθος' : 'Size'), `${file.size.toLocaleString(document.documentElement.lang)} bytes`], [(greekViewer ? 'Τελευταία τροποποίηση' : 'Last modified'), new Date(file.lastModified).toLocaleString(document.documentElement.lang)]]) {
		const label = document.createElement('dt');
		label.textContent = name;
		const detail = document.createElement('dd');
		detail.textContent = value;
		properties.querySelector('dl').append(label, detail);
	}
	document.getElementById('document-info').addEventListener('click', () => properties.showModal());
	const dragButton = document.createElement('button');
	dragButton.type = 'button';
	dragButton.className = 'pdf-action-button';
	dragButton.dataset.action = 'drag';
	const dragLabel = document.createElement('span');
	dragLabel.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M12 3v18M3 12h18M8 7l4-4 4 4M8 17l4 4 4-4M7 8l-4 4 4 4M17 8l4 4-4 4"/></svg>';
	dragButton.append(dragLabel);
	document.getElementById('document-print').before(dragButton);
	dragButton.after(window.createViewerImageCopyButton(() => new Promise((resolve, reject) => {
		const canvas = document.createElement('canvas');
		canvas.width = picture.naturalWidth;
		canvas.height = picture.naturalHeight;
		canvas.getContext('2d').drawImage(picture, 0, 0);
		canvas.toBlob(blob => {
			canvas.width = canvas.height = 0;
			if (blob) resolve(blob);
			else reject(new Error('Could not prepare the image for copying.'));
		}, 'image/png');
	}), signal));
	dragButton.classList.add('document-image-move');
	dragButton.title = (greekViewer ? 'Σύρετε την εικόνα στη σελίδα σας' : 'Drag this image to your page');
	dragButton.setAttribute('aria-label', (greekViewer ? 'Μετακίνηση εικόνας' : 'Move image'));
	dragButton.removeAttribute('aria-pressed');
	const dragImage = new Image();
	dragImage.className = 'document-move-image';
	dragImage.alt = '';
	dragImage.draggable = true;
	dragImage.setAttribute('aria-hidden', 'true');
	dragButton.append(dragImage);
	dragButton.setAttribute('aria-busy', 'true');
	new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(file);
	}).then(async dataUrl => {
		signal.throwIfAborted();
		dragImage.src = dataUrl;
		await dragImage.decode();
	}).catch(error => {
		if (signal.aborted) return;
		dragButton.title = (greekViewer ? `Δεν ήταν δυνατή η προετοιμασία της εικόνας. ${error.message}` : `Could not prepare image: ${error.message}`);
		console.error(`[ImageViewer] drag-prepare-failed | message=${error.message}`);
	}).finally(() => dragButton.removeAttribute('aria-busy'));
	dragImage.addEventListener('dragstart', event => {
		event.stopPropagation();
		if (dragButton.hasAttribute('aria-busy') || !dragImage.complete || !dragImage.naturalWidth) {
			event.preventDefault();
			return;
		}
		event.dataTransfer.effectAllowed = 'copy';
		event.dataTransfer.setDragImage(dragImage, 0, 0);
		document.documentElement.classList.add('image-move-dragging');
	});
	dragImage.addEventListener('dragend', () => document.documentElement.classList.remove('image-move-dragging'));
	let scale = 1;
	let fit = true;
	function resize() {
		const previousScale = scale;
		const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / previousScale;
		const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / previousScale;
		if (fit) scale = Math.min(1, viewport.clientWidth / picture.naturalWidth, viewport.clientHeight / picture.naturalHeight);
		stage.style.zoom = scale;
		viewport.scrollLeft = fit ? 0 : centerX * scale - viewport.clientWidth / 2;
		viewport.scrollTop = fit ? 0 : centerY * scale - viewport.clientHeight / 2;
		controls.querySelector('[data-action="fit"]').setAttribute('aria-pressed', String(fit));
		document.getElementById('document-zoom-level').textContent = Math.round(scale * 100) + '%';
	}
	controls.addEventListener('click', event => {
		const button = event.target.closest('button');
		if (!button) return;
		const action = button.dataset.action;
		if (!action) return;
		if (action === 'print') { window.print(); return; }
		if (action === 'drag') {
			event.preventDefault();
			return;
		}
		if (action === 'fit') {
			fit = !fit;
			if (!fit) scale = 1;
			resize();
			return;
		}
		fit = false;
		if (!fit) {
			const next = Math.max(0.01, Math.min(8, scale * (action === 'in' ? 1.15 : 1 / 1.15)));
			const x = (viewport.scrollLeft + viewport.clientWidth / 2) / scale;
			const y = (viewport.scrollTop + viewport.clientHeight / 2) / scale;
			scale = next;
			stage.style.zoom = scale;
			viewport.scrollLeft = x * scale - viewport.clientWidth / 2;
			viewport.scrollTop = y * scale - viewport.clientHeight / 2;
			controls.querySelector('[data-action="fit"]').setAttribute('aria-pressed', 'false');
			document.getElementById('document-zoom-level').textContent = Math.round(scale * 100) + '%';
		} else resize();
	});
	const observer = new ResizeObserver(() => { if (fit) resize(); });
	observer.observe(viewport);
	signal.addEventListener('abort', () => observer.disconnect(), { once: true });
	status.hidden = true;
	resize();
	try {
		await window.loadOcrLayers(file, [stage], new Map(), null, signal, picture);
		signal.throwIfAborted();
		selectKeyword(stage);
	} catch (error) {
		if (signal.aborted) return;
		status.hidden = false;
		status.textContent = `OCR: ${error.message}`;
		console.error(`[ImageViewer] ocr-layer-failed | message=${error.message}`);
	}
};
