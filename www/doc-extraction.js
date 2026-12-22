// Separate HTML pages first, then extract each page using the PDF storage format.
window.extractWordDocument = async function (buffer, isDocx, assertCurrent, signal) {
	const documentPages = await window.paginateWordDocument(buffer, isDocx, assertCurrent, signal);
	const pages = [];
	let parts;
	let images;
	let imageNumber = 0;
	let pageNumber = 0;

	async function appendImage(bytes, mimeType, rendererId) {
		const sourceDigest = await crypto.subtle.digest('SHA-256', bytes);
		const sourceHash = Array.from(new Uint8Array(sourceDigest), byte => byte.toString(16).padStart(2, '0')).join('');
		assertCurrent();
		const blob = new Blob([bytes], { type: mimeType });
		let bitmap;
		try {
			bitmap = await createImageBitmap(blob);
		} catch (error) {
			assertCurrent();
			console.warn(`[WordExtraction] image-unsupported | mimeType=${mimeType} | bytes=${blob.size} | message=${error.message}`);
			return;
		}
		let width, height;
		try {
			assertCurrent();
			width = bitmap.width;
			height = bitmap.height;
			if (['image/png', 'image/jpeg', 'image/webp'].includes(mimeType)) {
				bytes = await blob.arrayBuffer();
			} else {
				const canvas = new OffscreenCanvas(width, height);
				canvas.getContext('2d').drawImage(bitmap, 0, 0);
				bytes = await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
				mimeType = 'image/png';
			}
		} finally {
			bitmap.close();
		}
		imageNumber++;
		const image = await window.pdfWorkers.orientImage(new File([bytes], `word-image-${imageNumber}`, { type: mimeType }), signal);
		assertCurrent();
		const imageHash = image.imageHash;
		const startMarker = `[Image START | Number: ${imageNumber} | SHA-256: ${imageHash}]`;
		const endMarker = `[Image END | Number: ${imageNumber} | SHA-256: ${imageHash}]`;
		images.push({
			...image, imageNumber, pageNumber, startMarker, endMarker, rendererId, sourceHash
		});
		parts.push({ marker: `${startMarker} ${endMarker}` });
		console.log(`[WordExtraction] image-extracted | page=${pageNumber} | image=${imageNumber} | hash=${imageHash} | mimeType=${image.mimeType} | pixels=${image.width}x${image.height} | bytes=${image.bytes.byteLength}`);
	}

	for (const page of documentPages.pages) {
		pageNumber++;
		parts = [];
		images = [];
		async function appendNode(node) {
			assertCurrent();
			if (node.nodeType === Node.TEXT_NODE) {
				parts.push(node.textContent);
				return;
			}
			if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
			if (['SCRIPT', 'STYLE', 'TEMPLATE', 'HEAD'].includes(node.nodeName)) return;
			const block = /^(P|H|DIV|LI|LIST|LIST-ITEM|H[1-6]|TR|TD|TH|TABLE|TABLE-ROW|TABLE-CELL|BR|LINE-BREAK|HR|PRE|BLOCKQUOTE|UL|OL|DL|DT|DD)$/.test((node.localName || '').toUpperCase());
			if (node.localName === 's') {
				parts.push(' '.repeat(Number(node.getAttributeNS('urn:oasis:names:tc:opendocument:xmlns:text:1.0', 'c')) || 1));
				return;
			}
			if (node.localName === 'tab') { parts.push(' '); return; }
			if (block) parts.push(' ');
			if (node.nodeType === Node.ELEMENT_NODE) {
				for (const attribute of ['alt', 'title', 'aria-label', 'aria-description']) {
					const value = node.getAttribute(attribute);
					if (value) parts.push(` ${value} `);
				}
				if (node.nodeName === 'IMG') {
					const image = documentPages.images.get(node.getAttribute('data-word-image'));
					if (image) await appendImage(image.bytes, image.mimeType, node.getAttribute('data-word-image'));
				}
			}
			for (const child of node.childNodes) await appendNode(child);
			if (block) parts.push(' ');
		}
		await appendNode(page);
		// Clean text without changing the markers linking images to OCR.
		const textParts = [];
		let span = '';
		for (const part of parts) {
			if (typeof part === 'string') {
				span += part;
			} else {
				textParts.push(window.textCleaner.clean(span), part.marker);
				span = '';
			}
		}
		textParts.push(window.textCleaner.clean(span));
		pages.push({ text: textParts.filter(Boolean).join(' '), images });
	}
	assertCurrent();
	return pages;
};
