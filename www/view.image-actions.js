window.createViewerImageCopyButton = function (getBlob, signal, useEmoji = false) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'pdf-action-button';
	button.title = (greekViewer ? 'Αντιγραφή εικόνας' : 'Copy image');
	button.setAttribute('aria-label', button.title);
	const icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg>';
	button.innerHTML = useEmoji ? '📋' : icon;
	let timer;
	signal.addEventListener('abort', () => clearTimeout(timer), { once: true });
	button.addEventListener('click', async event => {
		event.stopPropagation();
		clearTimeout(timer);
		button.disabled = true;
		try {
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': getBlob() })]);
			if (signal.aborted) return;
			button.innerHTML = useEmoji ? '✔️' : '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="m5 12 4 4L19 6"/></svg>';
			button.title = (greekViewer ? 'Η εικόνα αντιγράφηκε' : 'Image copied');
		} catch (error) {
			if (signal.aborted) return;
			button.textContent = '!';
			button.title = (greekViewer ? `Η αντιγραφή απέτυχε. ${error.message}` : `Copy failed: ${error.message}`);
			console.error(`[ImageViewer] copy-failed | message=${error.message}`);
		} finally {
			button.disabled = false;
			button.setAttribute('aria-label', button.title);
			if (!signal.aborted) timer = setTimeout(() => {
				button.innerHTML = useEmoji ? '📋' : icon;
				button.title = (greekViewer ? 'Αντιγραφή εικόνας' : 'Copy image');
				button.setAttribute('aria-label', button.title);
			}, 2000);
		}
	});
	return button;
};

window.loadEmbeddedImageActions = async function (file, pages, pdfDocument, signal) {
	const entries = [];
	if (pdfDocument) {
		const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
		const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
		const database = await new Promise((resolve, reject) => {
			const request = indexedDB.open('ceres-pdf-search');
			request.onupgradeneeded = () => request.transaction.abort();
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		try {
			await new Promise((resolve, reject) => {
				const transaction = database.transaction(['documentText', 'images']);
				const documents = transaction.objectStore('documentText').openCursor();
				const attached = new Set();
				documents.onsuccess = () => {
					const cursor = documents.result;
					if (!cursor) return;
					const record = cursor.value;
					if (record.hash === hash || record.contentHash === hash) {
						const request = transaction.objectStore('images').index('documentHash').getAll(record.hash);
						request.onsuccess = () => {
							for (const image of request.result) {
								if (image.contentRevision !== record.contentRevision) continue;
								const key = `${image.pageNumber}:${image.imageNumber}`;
								if (attached.has(key)) continue;
								if (!image.placement) {
									console.warn(`[ImageActions] missing-placement | page=${image.pageNumber} | image=${image.imageNumber}`);
									continue;
								}
								attached.add(key);
								entries.push({ index: image.pageNumber - 1, placement: image.placement });
							}
						};
					}
					cursor.continue();
				};
				transaction.oncomplete = resolve;
				transaction.onabort = () => reject(transaction.error);
			});
		} finally { database.close(); }
	} else {
		for (const [index, page] of pages.entries()) {
			for (const picture of page.querySelectorAll('img[data-word-image]')) entries.push({ index, picture });
		}
		await Promise.all(entries.map(({ picture }) => picture.decode()));
	}
	signal.throwIfAborted();
	for (const { index, picture, placement } of entries) {
		const page = pages[index];
		if (!page) continue;
		const controls = document.createElement('div');
		controls.className = 'embedded-image-actions';
		controls.setAttribute('role', 'group');
		controls.setAttribute('aria-label', (greekViewer ? 'Ενέργειες εικόνας' : 'Image actions'));
		const drag = document.createElement('button');
		drag.type = 'button';
		drag.className = 'pdf-action-button document-image-move';
		drag.title = (greekViewer ? 'Σύρετε την εικόνα στη σελίδα σας' : 'Drag this image to your page');
		drag.setAttribute('aria-label', (greekViewer ? 'Μετακίνηση εικόνας' : 'Move image'));
		drag.innerHTML = '<span>↔️</span>';
		const transferable = new Image();
		transferable.className = 'document-move-image';
		transferable.alt = '';
		transferable.draggable = true;
		transferable.setAttribute('aria-hidden', 'true');
		drag.append(transferable);
		let preparation;
		function prepare() {
			if (preparation) return preparation;
			drag.setAttribute('aria-busy', 'true');
			preparation = (async () => {
				let blob;
				if (pdfDocument) blob = await pdfDocument.imageRegion(index, placement);
				else {
					const canvas = document.createElement('canvas');
					canvas.width = picture.naturalWidth;
					canvas.height = picture.naturalHeight;
					canvas.getContext('2d').drawImage(picture, 0, 0);
					blob = await new Promise((resolve, reject) => canvas.toBlob(result => {
						canvas.width = canvas.height = 0;
						if (result) resolve(result);
						else reject(new Error('Could not prepare the image.'));
					}, 'image/png'));
				}
				signal.throwIfAborted();
				transferable.src = await new Promise((resolve, reject) => {
					const reader = new FileReader();
					reader.onload = () => resolve(reader.result);
					reader.onerror = () => reject(reader.error);
					reader.readAsDataURL(blob);
				});
				await transferable.decode();
				signal.throwIfAborted();
				drag.title = (greekViewer ? 'Σύρετε την εικόνα στη σελίδα σας' : 'Drag this image to your page');
				return blob;
			})().catch(error => {
				preparation = null;
				throw error;
			}).finally(() => drag.removeAttribute('aria-busy'));
			return preparation;
		}
		controls.append(window.createViewerImageCopyButton(prepare, signal, true), drag);
		page.append(controls);
		function position() {
			if (placement) {
				controls.style.left = `${(placement.x + placement.width) * 100}%`;
				controls.style.top = `${placement.y * 100}%`;
			} else {
				const rect = picture.getBoundingClientRect();
				const base = page.getBoundingClientRect();
				const scale = base.width / page.offsetWidth;
				controls.style.left = `${(rect.right - base.left) / scale}px`;
				controls.style.top = `${(rect.top - base.top) / scale}px`;
			}
		}
		position();
		const observer = new ResizeObserver(position);
		observer.observe(page);
		if (picture) observer.observe(picture);
		signal.addEventListener('abort', () => observer.disconnect(), { once: true });
		for (const name of ['pointerenter', 'focus', 'pointerdown']) drag.addEventListener(name, () => {
			prepare().catch(error => {
				if (signal.aborted) return;
				drag.title = (greekViewer ? `Δεν ήταν δυνατή η προετοιμασία της εικόνας. ${error.message}` : `Could not prepare image: ${error.message}`);
				console.error(`[ImageActions] prepare-failed | message=${error.message}`);
			});
		});
		transferable.addEventListener('dragstart', event => {
			event.stopPropagation();
			if (drag.hasAttribute('aria-busy') || !transferable.complete || !transferable.naturalWidth) {
				event.preventDefault();
				drag.title = (greekViewer ? 'Περιμένετε να φορτωθεί η εικόνα και σύρετέ την ξανά.' : 'Wait for the image to load, then drag again.');
				return;
			}
			event.dataTransfer.effectAllowed = 'copy';
			event.dataTransfer.setDragImage(transferable, 0, 0);
			document.documentElement.classList.add('image-move-dragging');
		});
		transferable.addEventListener('dragend', () => document.documentElement.classList.remove('image-move-dragging'));
	}
};
