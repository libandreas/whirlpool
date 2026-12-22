// OCR boxes are normalized in the oriented recognition image, not in the page.
window.loadOcrLayers = async function (file, pages, images, pdfDocument, signal, standaloneImage = null) {
	const isPdf = Boolean(pdfDocument);
	const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
	const contentHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
	const database = await new Promise((resolve, reject) => {
		const request = indexedDB.open('ceres-pdf-search');
		request.onupgradeneeded = () => request.transaction.abort();
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	let entries;
	try {
		if (!database.objectStoreNames.contains('ocrLayout')) return;
		entries = await new Promise((resolve, reject) => {
			const transaction = database.transaction(['documentText', 'images', 'ocrText', 'ocrLayout']);
			const results = [];
			const documents = transaction.objectStore('documentText').openCursor();
			documents.onsuccess = () => {
				const cursor = documents.result;
				if (!cursor) return;
				const record = cursor.value;
				if (record.hash === contentHash || record.contentHash === contentHash) {
					const request = transaction.objectStore('images').index('documentHash').getAll(record.hash);
					request.onsuccess = () => {
						for (const image of request.result) {
							if (image.contentRevision !== record.contentRevision) continue;
							const recognition = transaction.objectStore('ocrText').get([record.hash, image.imageNumber]);
							recognition.onsuccess = () => {
								const ocr = recognition.result;
								if (!ocr || ocr.status !== 'complete' || ocr.version !== 2 || ocr.contentRevision !== record.contentRevision || ocr.imageHash !== image.imageHash) return;
								const layout = transaction.objectStore('ocrLayout').get([image.imageHash, ocr.languages, ocr.version]);
								layout.onsuccess = () => { if (layout.result) results.push({ image, layout: layout.result }); };
							};
						}
					};
				}
				cursor.continue();
			};
			transaction.oncomplete = () => resolve(results);
			transaction.onabort = () => reject(transaction.error);
		});
	} finally { database.close(); }
	signal.throwIfAborted();
	const sourceHashes = new Map();
	if (!isPdf) for (const [id, image] of images) {
		const hash = await crypto.subtle.digest('SHA-256', image.bytes);
		sourceHashes.set(id, Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join(''));
	}
	const attached = new Set();
	for (const { image, layout } of entries) {
		const page = pages[image.pageNumber - 1];
		const key = `${image.pageNumber}:${image.imageNumber}`;
		if (!page || attached.has(key)) continue;
		let picture;
		if (isPdf) {
			if (!image.placement) continue;
			await pdfDocument.prepareText(image.pageNumber - 1);
		} else {
			picture = standaloneImage || Array.from(page.querySelectorAll('img[data-word-image]')).find(node => node.dataset.wordImage === image.rendererId && sourceHashes.get(node.dataset.wordImage) === image.sourceHash);
			if (!picture) continue;
			await picture.decode();
		}
		attached.add(key);
		const layer = document.createElement('div');
		layer.className = 'document-ocr-layer';
		if (new URLSearchParams(location.search).get('ocrDebug') === '1') layer.classList.add('document-ocr-debug');
		layer.dataset.ocrImage = image.imageNumber;
		layer.dataset.imageHash = image.imageHash;
		const text = document.createElement('div');
		text.className = 'document-ocr-text';
		layer.append(text);
		for (const word of layout.words) {
			const span = document.createElement('span');
			span.textContent = word.text;
			span.dataset.searchStart = word.searchStart;
			span.dataset.searchEnd = word.searchEnd;
			span.style.left = `${word.x * 100}%`;
			span.style.top = `${word.y * 100}%`;
			span.style.width = `${word.width * 100}%`;
			span.style.height = `${word.height * 100}%`;
			text.append(span, document.createTextNode(' '));
		}
		signal.throwIfAborted();
		page.append(layer);
		const rotation = isPdf ? image.orientationRotation : image.pageRotation;
		const measuring = document.createElement('canvas').getContext('2d');
		function position() {
			let width, height;
			let contentWidth, contentHeight, contentLeft = 0, contentTop = 0;
			if (picture) {
				width = picture.clientWidth;
				height = picture.clientHeight;
				let matrix = new DOMMatrix();
				for (let node = picture; node && node !== page; node = node.parentElement) {
					const transform = getComputedStyle(node).transform;
					if (transform !== 'none') matrix = new DOMMatrix(transform).multiply(matrix);
				}
				matrix.e = matrix.f = 0;
				const corners = [[0, 0], [width, 0], [0, height], [width, height]].map(([x, y]) => matrix.transformPoint({ x, y }));
				const rect = picture.getBoundingClientRect(), base = page.getBoundingClientRect();
				const scale = base.width / page.offsetWidth;
				matrix.e = (rect.left - base.left) / scale - Math.min(...corners.map(point => point.x));
				matrix.f = (rect.top - base.top) / scale - Math.min(...corners.map(point => point.y));
				layer.style.transform = matrix.toString();
				const style = getComputedStyle(picture);
				const naturalWidth = picture.naturalWidth, naturalHeight = picture.naturalHeight;
				let fitX = width / naturalWidth, fitY = height / naturalHeight;
				if (style.objectFit === 'contain') fitX = fitY = Math.min(fitX, fitY);
				else if (style.objectFit === 'cover') fitX = fitY = Math.max(fitX, fitY);
				else if (style.objectFit === 'none') fitX = fitY = 1;
				else if (style.objectFit === 'scale-down') fitX = fitY = Math.min(1, fitX, fitY);
				contentWidth = naturalWidth * fitX;
				contentHeight = naturalHeight * fitY;
				const position = style.objectPosition.split(' ');
				contentLeft = position[0].endsWith('%') ? (width - contentWidth) * parseFloat(position[0]) / 100 : parseFloat(position[0]);
				contentTop = position[1].endsWith('%') ? (height - contentHeight) * parseFloat(position[1]) / 100 : parseFloat(position[1]);
			} else {
				width = page.clientWidth * image.placement.width;
				height = page.clientHeight * image.placement.height;
				layer.style.left = `${image.placement.x * 100}%`;
				layer.style.top = `${image.placement.y * 100}%`;
				contentWidth = width;
				contentHeight = height;
			}
			layer.style.width = `${width}px`;
			layer.style.height = `${height}px`;
			const sideways = rotation === 90 || rotation === 270;
			text.style.left = `${contentLeft}px`;
			text.style.top = `${contentTop}px`;
			text.style.width = `${sideways ? contentHeight : contentWidth}px`;
			text.style.height = `${sideways ? contentWidth : contentHeight}px`;
			text.style.transform = rotation === 90 ? `matrix(0,-1,1,0,0,${contentHeight})`
				: rotation === 180 ? `matrix(-1,0,0,-1,${contentWidth},${contentHeight})`
				: rotation === 270 ? `matrix(0,1,-1,0,${contentWidth},0)` : 'none';
			for (const [index, span] of Array.from(text.children).entries()) {
				const word = layout.words[index];
				const fontSize = word.height * (sideways ? contentWidth : contentHeight);
				span.style.fontSize = `${fontSize}px`;
				measuring.font = `${fontSize}px sans-serif`;
				const natural = measuring.measureText(word.text).width;
				span.style.width = `${natural}px`;
				span.style.transform = `scaleX(${word.width * (sideways ? contentHeight : contentWidth) / Math.max(1, natural)})`;
				if (isPdf) {
					const box = span.getBoundingClientRect();
					span.style.visibility = Array.from(page.querySelectorAll('.pdf-text-layer span')).some(native => {
						const existing = native.getBoundingClientRect();
						return existing.width > 0 && existing.height > 0 && existing.left < box.right && existing.right > box.left && existing.top < box.bottom && existing.bottom > box.top;
					}) ? 'hidden' : 'visible';
				}
			}
		}
		const observer = new ResizeObserver(position);
		observer.observe(page);
		if (picture) observer.observe(picture);
		signal.addEventListener('abort', () => observer.disconnect(), { once: true });
		position();
	}
};
