window.preparePdfDocument = async function (buffer, signal, onProgress) {
	const pdfjs = await window.pdfWorkers.loadPdf();
	const loading = pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, wasmUrl: new URL('pdfjs-wasm/', document.baseURI).href, useWorkerFetch: false });
	signal.addEventListener('abort', () => loading.destroy(), { once: true });
	signal.throwIfAborted();
	const documentPdf = await loading.promise;
	const metadata = await documentPdf.getMetadata();
	const properties = [
		...Object.entries(metadata.info),
		...(metadata.metadata === null ? [] : Array.from(metadata.metadata, ([name, value]) => [`XMP: ${name}`, value]))
	];
	const pages = [];
	const states = [];
	const printStyles = document.createElement('style');
	document.head.append(printStyles);
	for (let number = 1; number <= documentPdf.numPages; number++) {
		signal.throwIfAborted();
		const page = await documentPdf.getPage(number);
		const viewport = page.getViewport({ scale: 4 / 3 });
		const element = document.createElement('section');
		element.className = 'pdf-document-page';
		element.style.width = `${viewport.width}px`;
		element.style.height = `${viewport.height}px`;
		element.dataset.pagePadding = '0px';
		element.dataset.printPage = `pdf-sheet-${number}`;
		printStyles.textContent += `@page pdf-sheet-${number} { size: ${viewport.width}px ${viewport.height}px; margin: 0; }\n`;
		pages.push(element);
		states.push({ page, viewport, element, resolution: 0, pending: null, textPending: null });
		onProgress?.(`Preparing pages… ${number} of ${documentPdf.numPages}`);
		await new Promise(resolve => setTimeout(resolve, 0));
	}
	async function prepareText(index) {
		const state = states[index];
		if (!state.textPending) state.textPending = (async () => {
			signal.throwIfAborted();
			const text = document.createElement('div');
			text.className = 'pdf-text-layer';
			text.style.setProperty('--total-scale-factor', 4 / 3);
			state.element.append(text);
			await new pdfjs.TextLayer({ container: text, viewport: state.viewport,
				textContentSource: await state.page.getTextContent() }).render();
		})();
		await state.textPending;
	}
	async function render(index, zoom) {
		const state = states[index];
		const resolution = Math.min(zoom * devicePixelRatio, Math.sqrt(16000000 / (state.viewport.width * state.viewport.height)));
		while (state.pending) await state.pending;
		signal.throwIfAborted();
		if (state.resolution >= resolution) return;
		state.pending = (async () => {
			const canvas = document.createElement('canvas');
			canvas.width = Math.ceil(state.viewport.width * resolution);
			canvas.height = Math.ceil(state.viewport.height * resolution);
			await state.page.render({ canvasContext: canvas.getContext('2d'), viewport: state.viewport,
				transform: [resolution, 0, 0, resolution, 0, 0] }).promise;
			await prepareText(index);
			const previousCanvas = state.element.querySelector('canvas');
			if (previousCanvas) {
				previousCanvas.remove();
				previousCanvas.width = previousCanvas.height = 0;
			}
			state.element.prepend(canvas);
			state.resolution = resolution;
		})();
		try { await state.pending; }
		finally { state.pending = null; }
	}
	async function thumbnail(index, container) {
		const viewport = states[index].page.getViewport({ scale: 126 / states[index].page.getViewport({ scale: 1 }).width });
		const canvas = document.createElement('canvas');
		canvas.width = Math.ceil(viewport.width);
		canvas.height = Math.ceil(viewport.height);
		await states[index].page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
		container.replaceChildren(canvas);
	}
	async function imageRegion(index, placement) {
		signal.throwIfAborted();
		const state = states[index];
		const viewport = state.page.getViewport({ scale: 2 });
		const left = Math.max(0, Math.floor(placement.x * viewport.width));
		const top = Math.max(0, Math.floor(placement.y * viewport.height));
		const right = Math.min(Math.ceil(viewport.width), Math.ceil((placement.x + placement.width) * viewport.width));
		const bottom = Math.min(Math.ceil(viewport.height), Math.ceil((placement.y + placement.height) * viewport.height));
		if (right <= left || bottom <= top) throw new Error('The image is outside the PDF page.');
		const canvas = document.createElement('canvas');
		canvas.width = right - left;
		canvas.height = bottom - top;
		try {
			// Render the final page composition directly into the image's clipped region.
			const task = state.page.render({ canvasContext: canvas.getContext('2d'), viewport, transform: [1, 0, 0, 1, -left, -top] });
			const cancel = () => task.cancel();
			signal.addEventListener('abort', cancel, { once: true });
			try { await task.promise; } finally { signal.removeEventListener('abort', cancel); }
			signal.throwIfAborted();
			return await new Promise((resolve, reject) => canvas.toBlob(blob => {
				if (blob) resolve(blob);
				else reject(new Error('Could not export the PDF image.'));
			}, 'image/png'));
		} finally { canvas.width = canvas.height = 0; }
	}
	return { pages, images: new Map(), properties, render, thumbnail, prepareText, imageRegion };
};
