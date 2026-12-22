const viewerParameters = new URLSearchParams(location.hash.slice(1));
const greekViewer = viewerParameters.get('lang') === 'el';

(async () => {
	const parameters = viewerParameters;
	const status = document.getElementById('document-status');
	const pageContainer = document.getElementById('document-pages');
	const thumbnails = document.getElementById('document-thumbnails');
	const pageInput = document.getElementById('document-page-number');
	const previous = document.getElementById('document-previous');
	const next = document.getElementById('document-next');
	if (greekViewer) {
		document.documentElement.lang = 'el-GR';
		status.textContent = 'Άνοιγμα εγγράφου…';
		document.getElementById('document-properties-title').textContent = 'Ιδιότητες εγγράφου';
		for (const [element, label] of [
			[document.getElementById('document-pages-toggle'), 'Σελίδες'],
			[document.getElementById('document-navigation'), 'Περιήγηση στις σελίδες'],
			[previous, 'Προηγούμενη σελίδα'], [next, 'Επόμενη σελίδα'], [pageInput, 'Αριθμός σελίδας'],
			[document.getElementById('document-zoom-out'), 'Σμίκρυνση'],
			[document.getElementById('document-zoom-in'), 'Μεγέθυνση'],
			[document.getElementById('document-zoom-level'), 'Ποσοστό μεγέθυνσης'],
			[document.getElementById('document-fit-page'), 'Προσαρμογή στη σελίδα'],
			[document.getElementById('document-two-pages'), 'Προβολή δύο σελίδων'],
			[document.getElementById('document-info'), 'Ιδιότητες εγγράφου'],
			[document.getElementById('document-print'), 'Εκτύπωση'],
			[document.getElementById('document-download'), 'Λήψη'],
			[document.getElementById('document-sheet-tabs'), 'Φύλλα εργασίας'],
			[document.querySelector('#document-properties button'), 'Κλείσιμο'],
			[thumbnails, 'Σελίδες'], [pageContainer, 'Έγγραφο']
		]) {
			element.setAttribute('aria-label', label);
			if (element.hasAttribute('title')) element.title = label;
		}
	}
	const controller = new AbortController();
	const assertCurrent = () => controller.signal.throwIfAborted();
	const objectUrls = [];
	function selectKeyword(root) {
		const keyword = parameters.get('keyword');
		if (!keyword) return;
		if (parameters.has('image') && parameters.has('start') && parameters.has('end')) {
			const start = Number(parameters.get('start')), end = Number(parameters.get('end'));
			const matches = Array.from(root.querySelectorAll('[data-search-start]')).filter(span =>
				Number(span.dataset.searchStart) >= 0 && Number(span.dataset.searchStart) < end && Number(span.dataset.searchEnd) > start && getComputedStyle(span).visibility !== 'hidden');
			if (!matches.length) return;
			const range = document.createRange();
			range.setStart(matches[0].firstChild, 0);
			range.setEnd(matches.at(-1).firstChild, matches.at(-1).firstChild.length);
			const selection = window.getSelection();
			selection.removeAllRanges();
			selection.addRange(range);
			matches[0].scrollIntoView({ block: 'center', inline: 'nearest' });
			document.addEventListener('pointerdown', () => selection.removeAllRanges(), { once: true });
			return;
		}
		const characters = [];
		const positions = [];
		const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		for (let node = walker.nextNode(); node; node = walker.nextNode()) {
			if (node.parentElement.closest('style, script, th, button, .document-ocr-layer')) continue;
			for (let offset = 0; offset < node.length; offset++) {
				const character = node.data[offset];
				if (/\s/u.test(character)) {
					if (characters.at(-1) === ' ') continue;
					characters.push(' ');
				} else characters.push(character);
				positions.push({ node, offset });
			}
		}
		const term = keyword.replace(/\s+/gu, ' ').trim();
		const start = characters.join('').indexOf(term);
		if (!term || start < 0) return;
		const first = positions[start];
		const last = positions[start + term.length - 1];
		const range = document.createRange();
		range.setStart(first.node, first.offset);
		range.setEnd(last.node, last.offset + 1);
		const selection = window.getSelection();
		selection.removeAllRanges();
		selection.addRange(range);
		first.node.parentElement.scrollIntoView({ block: 'center', inline: 'nearest' });
		document.addEventListener('pointerdown', () => selection.removeAllRanges(), { once: true });
	}
	let observer;
	let pageResizeObserver;
	window.addEventListener('pagehide', event => {
		if (event.persisted) return;
		controller.abort();
		observer?.disconnect();
		pageResizeObserver?.disconnect();
		for (const url of objectUrls) URL.revokeObjectURL(url);
	});

	try {
		const hash = parameters.get('hash');
		const folderId = parameters.get('folderId');
		const path = parameters.get('path');
		let file;
		let sourceDirectory;
		let sourceFilename;
		if (hash && !folderId && !path && /^[a-f0-9]{64}$/.test(hash)) {
			file = await window.pdfSourceCache.readFile(hash);
		} else if (!hash && folderId && path) {
			const names = path.split('/');
			if (names.some(name => !name || name === '.' || name === '..' || name.includes('\\'))) {
				throw new Error('Invalid file path.');
			}
			const sidebarPath = new URL('index-3.html', location.href).pathname;
			let folder;
			if (typeof APP_HOST_ORIGIN !== 'undefined') {
				const folders = JSON.parse(localStorage.getItem(`computer-projects:${sidebarPath}`) || '[]');
				const saved = folders.find(entry => entry.id === folderId);
				if (saved) folder = { handle: new window.FileSystemDirectoryHandle(saved.name, saved.path) };
			} else {
			const database = await new Promise((resolve, reject) => {
				const request = indexedDB.open('ceres-folder-access', 1);
				request.onupgradeneeded = () => request.transaction.abort();
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(new Error('No saved folder access was found.'));
			});
			let folders;
			try {
				folders = await new Promise((resolve, reject) => {
					const transaction = database.transaction('directory-handles', 'readonly');
					const request = transaction.objectStore('directory-handles').get(`active-project:${sidebarPath}`);
					transaction.oncomplete = () => resolve(request.result);
					transaction.onabort = () => reject(transaction.error);
				});
			} finally {
				database.close();
			}
			folder = folders?.find(entry => entry.id === folderId);
			}
			if (!folder || await folder.handle.queryPermission({ mode: 'read' }) !== 'granted') {
				throw new Error('Folder access is unavailable. Reconnect the folder to open this document.');
			}
			sourceDirectory = folder.handle;
			sourceFilename = names.pop();
			for (const name of names) sourceDirectory = await sourceDirectory.getDirectoryHandle(name);
			file = await (await sourceDirectory.getFileHandle(sourceFilename)).getFile();
		} else {
			throw new Error('Invalid document link.');
		}
		assertCurrent();
		document.title = `${file.name} | Whirlpool`;
		document.getElementById('document-title').textContent = file.name;
		document.getElementById('document-title').title = file.name;
		const locate = document.getElementById('document-download');
		if (file.type.startsWith('image/')) {
			locate.remove();
			await window.openImageViewer(file, controller.signal, selectKeyword);
			return;
		}
		document.getElementById('document-print').before(locate);
		locate.textContent = '📂';
		locate.title = (greekViewer ? 'Άνοιγμα στην Εξερεύνηση αρχείων' : 'Open in File Explorer');
		locate.setAttribute('aria-label', locate.title);
		const pathKey = 'whirlpool-file-path:' + hash;
		function updateLocate() {
			locate.disabled = !window.hostStdio || Boolean(hash && !localStorage.getItem(pathKey));
			locate.classList.toggle('folder-disconnected', locate.disabled);
		}
		updateLocate();
		if (hash) window.addEventListener('storage', event => {
			if (event.key === pathKey || event.key === null) updateLocate();
		}, { signal: controller.signal });
		locate.addEventListener('click', () => window.pdfSourceCache.revealFile(hash,
			sourceDirectory ? () => sourceDirectory.getFileHandle(sourceFilename) : null));
		const requestedPage = parameters.has('page') ? Number(parameters.get('page')) : 1;
		if (!Number.isSafeInteger(requestedPage) || requestedPage < 1) throw new Error('Invalid page number.');

		const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
		const useNativePdfViewer = false;
		if (isPdf && useNativePdfViewer) {
			const url = URL.createObjectURL(new Blob([file], { type: 'application/pdf' }));
			objectUrls.push(url);
			const frame = document.createElement('iframe');
			frame.className = 'document-native-pdf';
			frame.title = file.name;
			frame.src = `${url}#page=${requestedPage}`;
			document.querySelector('.document-viewer-body').replaceChildren(frame);
			status.hidden = true;
			return;
		}
		function setupFileActions(type, details) {
			const properties = document.getElementById('document-properties');
			for (const [label, value] of [
				[(greekViewer ? 'Όνομα αρχείου' : 'Filename'), file.name],
				[(greekViewer ? 'Τύπος αρχείου' : 'Type'), type],
				...details,
				[(greekViewer ? 'Μέγεθος' : 'Size'), `${file.size.toLocaleString(document.documentElement.lang)} bytes`],
				[(greekViewer ? 'Τελευταία τροποποίηση' : 'Last modified'), new Date(file.lastModified).toLocaleString(document.documentElement.lang)]
			]) {
				if (value == null || value === '') continue;
				const term = document.createElement('dt');
				term.textContent = label;
				const description = document.createElement('dd');
				description.textContent = value instanceof Date ? value.toLocaleString(document.documentElement.lang)
					: typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
				properties.querySelector('dl').append(term, description);
			}
			document.getElementById('document-info').addEventListener('click', () => properties.showModal());
			document.getElementById('document-actions').hidden = false;
		}
		if (/\.(pptx?|odp)$/i.test(file.name) || ['application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.oasis.opendocument.presentation'].includes(file.type)) {
			await window.openPresentationViewer(file, requestedPage, controller.signal, setupFileActions, selectKeyword);
			return;
		}
		if (/\.xlsx?$/i.test(file.name) || ['application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'].includes(file.type)) {
			status.textContent = (greekViewer ? 'Προετοιμασία φύλλων εργασίας…' : 'Preparing sheets…');
			const workbook = XLSX.read(await file.arrayBuffer(), { type: 'array', cellHTML: false, cellStyles: true, sheetStubs: true });
			assertCurrent();
			const requestedSheet = parameters.has('sheet') ? Number(parameters.get('sheet')) : 1;
			if (!Number.isSafeInteger(requestedSheet) || requestedSheet < 1 || requestedSheet > workbook.SheetNames.length) {
				throw new Error('Invalid sheet number.');
			}
			const tabs = document.getElementById('document-sheet-tabs');
			document.body.classList.add('document-viewer-excel');
			document.getElementById('document-pages-toggle').disabled = true;
			document.getElementById('document-navigation').hidden = true;
			document.getElementById('document-two-pages').hidden = true;
			document.getElementById('document-print').hidden = true;
			pageContainer.setAttribute('role', 'tabpanel');
			function selectSheet(number) {
				const name = workbook.SheetNames[number - 1];
				const sheet = workbook.Sheets[name];
				const html = XLSX.utils.sheet_to_html(sheet, { id: 'excel-sheet', editable: false });
				const parsed = new DOMParser().parseFromString(html, 'text/html');
				const table = parsed.querySelector('table');
				for (const cell of table.querySelectorAll('td[id^="excel-sheet-"]')) {
					const address = cell.id.slice('excel-sheet-'.length);
					const fill = sheet[address]?.s;
					const color = fill?.fgColor?.rgb;
					if (fill?.patternType === 'solid' && typeof color === 'string' && /^[\da-f]{6}$/i.test(color)) {
						cell.style.backgroundColor = '#' + color;
					}
				}
				for (const link of table.querySelectorAll('a')) link.replaceWith(...link.childNodes);
				if (sheet['!ref']) {
					const { s: start, e: end } = XLSX.utils.decode_range(sheet['!ref']);
					for (const [index, row] of Array.from(table.rows).entries()) {
						const label = parsed.createElement('th');
						label.scope = 'row';
						label.textContent = start.r + index + 1;
						row.prepend(label);
					}
					const header = table.createTHead().insertRow();
					header.append(parsed.createElement('th'));
					for (let column = start.c; column <= end.c; column++) {
						const label = parsed.createElement('th');
						label.scope = 'col';
						label.textContent = XLSX.utils.encode_col(column);
						header.append(label);
					}
				}
				pageContainer.replaceChildren(table);
				pageContainer.scrollTo(0, 0);
				pageContainer.setAttribute('aria-labelledby', `document-sheet-${number}`);
				for (const [index, tab] of Array.from(tabs.children).entries()) {
					tab.setAttribute('aria-selected', String(index + 1 === number));
					tab.tabIndex = index + 1 === number ? 0 : -1;
				}
				parameters.delete('page');
				parameters.set('sheet', number);
				history.replaceState(null, '', '#' + parameters);
			}
			for (const [index, name] of workbook.SheetNames.entries()) {
				const tab = document.createElement('button');
				tab.type = 'button';
				tab.className = 'pdf-action-button';
				tab.id = `document-sheet-${index + 1}`;
				tab.textContent = name;
				tab.setAttribute('role', 'tab');
				tab.setAttribute('aria-controls', 'document-pages');
				tab.addEventListener('click', () => selectSheet(index + 1));
				tab.addEventListener('keydown', event => {
					let target;
					if (event.key === 'ArrowRight') target = (index + 1) % workbook.SheetNames.length;
					else if (event.key === 'ArrowLeft') target = (index + workbook.SheetNames.length - 1) % workbook.SheetNames.length;
					else if (event.key === 'Home') target = 0;
					else if (event.key === 'End') target = workbook.SheetNames.length - 1;
					else return;
					event.preventDefault();
					selectSheet(target + 1);
					tabs.children[target].focus();
				});
				tabs.append(tab);
			}
			selectSheet(requestedSheet);
			const type = /\.xlsx$/i.test(file.name) || file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ? 'XLSX' : 'XLS';
			setupFileActions(type, [
				[(greekViewer ? 'Φύλλα εργασίας' : 'Sheets'), workbook.SheetNames.length],
				...Object.entries(workbook.Props || {}),
				...Object.entries(workbook.Custprops || {}).map(([name, value]) => [`Custom: ${name}`, value])
			]);
			tabs.hidden = false;
			tabs.children[requestedSheet - 1].scrollIntoView({ block: 'nearest', inline: 'nearest' });
			status.hidden = true;
			document.querySelector('.document-viewer-toolbar').hidden = false;
			selectKeyword(pageContainer);
			return;
		}
		const isDocx = file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || /\.docx$/i.test(file.name);
		const isDoc = file.type === 'application/msword' || /\.doc$/i.test(file.name);
		const isOdt = file.type === 'application/vnd.oasis.opendocument.text' || /\.odt$/i.test(file.name);
		if (!isDocx && !isDoc && !isOdt && !isPdf) throw new Error('This viewer opens DOC, DOCX, ODT, PDF, XLS and XLSX files.');
		status.textContent = (greekViewer ? 'Προετοιμασία σελίδων…' : 'Preparing pages…');
		const buffer = await file.arrayBuffer();
		const onProgress = message => { status.textContent = message; };
		const pdfDocument = isPdf ? await window.preparePdfDocument(buffer, controller.signal, onProgress) : null;
		const { pages, images, properties } = pdfDocument || await window.paginateWordDocument(buffer, isOdt ? 'odt' : isDocx, assertCurrent, controller.signal, onProgress);
		if (isDocx) {
			const archive = await JSZip.loadAsync(buffer);
			for (const name of ['core', 'app', 'custom']) {
				const entry = archive.file(`docProps/${name}.xml`);
				if (!entry) continue;
				const xml = new DOMParser().parseFromString(await entry.async('string'), 'application/xml');
				if (xml.querySelector('parsererror')) throw new Error(`Invalid document properties: ${name}.xml`);
				for (const property of xml.documentElement.children) {
					const label = name === 'custom' ? `Custom: ${property.getAttribute('name')}` : property.localName;
					const values = Array.from(property.querySelectorAll('*')).filter(element => !element.children.length);
					properties.push([label, values.length ? values.map(element => element.textContent).join('\n') : property.textContent]);
				}
			}
			assertCurrent();
		}
		function showRenderError(error) {
			if (controller.signal.aborted) return;
			status.hidden = false;
			status.textContent = error.message;
			console.error(`[DocumentViewer] render-failed | message=${error.message}`);
		}
		assertCurrent();
		const imageUrls = new Map();
		for (const [id, image] of images) {
			const url = URL.createObjectURL(new Blob([image.bytes], { type: image.mimeType }));
			imageUrls.set(id, url);
			objectUrls.push(url);
		}
		const sheets = [];
		for (const [index, page] of pages.entries()) {
			for (const image of page.querySelectorAll('img[data-word-image]')) image.src = imageUrls.get(image.dataset.wordImage);
			const sheet = document.createElement('article');
			sheet.className = 'document-viewer-sheet';
			if (page.dataset.pagePadding) {
				sheet.style.padding = page.dataset.pagePadding;
				sheet.style.width = page.style.width;
				sheet.style.height = page.style.height;
			}
			sheet.dataset.page = index + 1;
			if (isPdf) sheet.style.page = page.dataset.printPage;
			sheet.setAttribute('aria-label', (greekViewer ? `Σελίδα ${index + 1}` : `Page ${index + 1}`));
			sheet.append(page);
			sheets.push(sheet);
			pageContainer.append(sheet);
			status.textContent = (greekViewer ? `Φόρτωση σελίδων… ${index + 1} από ${pages.length}` : `Loading pages… ${index + 1} of ${pages.length}`);
			await new Promise(resolve => setTimeout(resolve, 0));
		}
		let currentPage = Math.min(requestedPage, pages.length);
		function selectPage(number, scroll) {
			if (!Number.isInteger(number) || number < 1 || number > pages.length) {
				pageInput.value = currentPage;
				return;
			}
			currentPage = number;
			pageInput.value = number;
			previous.disabled = number === 1;
			next.disabled = number === pages.length;
			for (const button of thumbnails.children) {
				button.setAttribute('aria-current', String(Number(button.dataset.page) === number));
			}
			parameters.set('page', number);
			history.replaceState(null, '', '#' + parameters);
			if (scroll) {
				const top = sheets[number - 1].getBoundingClientRect().top - pageContainer.getBoundingClientRect().top + pageContainer.scrollTop;
				pageContainer.scrollTo({ top: Math.max(0, top - 16), behavior: 'instant' });
			}
		}
		pageInput.max = pages.length;
		document.getElementById('document-page-total').textContent = pages.length;
		document.getElementById('document-navigation').addEventListener('submit', event => {
			event.preventDefault();
			selectPage(pageInput.valueAsNumber, true);
		});
		previous.addEventListener('click', () => selectPage(currentPage - 1, true));
		next.addEventListener('click', () => selectPage(currentPage + 1, true));
		const fitButton = document.getElementById('document-fit-page');
		const zoomOut = document.getElementById('document-zoom-out');
		const zoomIn = document.getElementById('document-zoom-in');
		const zoomLevel = document.getElementById('document-zoom-level');
		const pageWidth = sheets[0].offsetWidth;
		const pageHeight = sheets[0].offsetHeight;
		let fitPage = false;
		let fitWidth = true;
		let twoPages = false;
		let scale = 1;
		function resizePages() {
			const columns = twoPages ? 2 : 1;
			if (fitPage || fitWidth) {
				const widthScale = (pageContainer.clientWidth - 32 - (columns - 1) * 16) / (pageWidth * columns);
				const heightScale = (pageContainer.clientHeight - 32) / pageHeight;
				scale = Math.max(0.01, fitWidth ? Math.min(1, widthScale) : Math.min(widthScale, heightScale));
			}
			fitButton.setAttribute('aria-pressed', String(fitPage));
			zoomLevel.textContent = Math.round(scale * 100) + '%';
			zoomOut.disabled = scale <= 0.01;
			zoomIn.disabled = scale >= 4;
			pageContainer.style.setProperty('--document-page-scale', scale);
			pageContainer.style.setProperty('--document-scaled-width', `${pageWidth * scale}px`);
			selectPage(currentPage, true);
			if (pdfDocument) {
				const bounds = pageContainer.getBoundingClientRect();
				for (const [index, sheet] of sheets.entries()) {
					const rect = sheet.getBoundingClientRect();
					if (rect.bottom >= bounds.top && rect.top <= bounds.bottom) pdfDocument.render(index, scale).catch(showRenderError);
				}
			}
		}
		for (const [button, factor] of [[zoomOut, 1 / 1.15], [zoomIn, 1.15]]) {
			button.addEventListener('click', () => {
				fitPage = false;
				fitWidth = false;
				scale = Math.max(0.01, Math.min(4, scale * factor));
				resizePages();
			});
		}
		document.getElementById('document-two-pages').addEventListener('click', event => {
			twoPages = !twoPages;
			if (twoPages) {
				fitPage = true;
				fitWidth = false;
			}
			pageContainer.classList.toggle('document-two-pages', twoPages);
			event.currentTarget.setAttribute('aria-pressed', String(twoPages));
			resizePages();
		});
		setupFileActions(isPdf ? 'PDF' : isOdt ? 'ODT' : isDocx ? 'DOCX' : 'DOC', [
			[(greekViewer ? 'Αριθμός σελίδων' : 'Viewer pages'), pages.length],
			[(greekViewer ? 'Διαστάσεις σελίδας' : 'Page dimensions'), `${pageWidth} × ${pageHeight} px`],
			...properties
		]);
		document.getElementById('document-print').addEventListener('click', async () => {
			try {
			if (pdfDocument) {
				for (let index = 0; index < pages.length; index++) await pdfDocument.render(index, 2);
			}
			await document.fonts.ready;
			await Promise.all(Array.from(pageContainer.querySelectorAll('img'), image => image.decode()));
			window.print();
			} catch (error) { showRenderError(error); }
		});
		fitButton.addEventListener('click', () => {
			fitWidth = false;
			fitPage = !fitPage;
			if (!fitPage) scale = 1;
			resizePages();
		});
		pageResizeObserver = new ResizeObserver(() => {
			if (fitPage || fitWidth) resizePages();
		});
		pageResizeObserver.observe(pageContainer);
		document.getElementById('document-pages-toggle').addEventListener('click', event => {
			if (!thumbnails.childElementCount) {
				for (const [index, sheet] of sheets.entries()) {
					const button = document.createElement('button');
					button.type = 'button';
					button.className = 'document-thumbnail';
					button.dataset.page = index + 1;
					button.setAttribute('aria-label', (greekViewer ? `Σελίδα ${index + 1}` : `Page ${index + 1}`));
					const preview = document.createElement('span');
					preview.className = 'document-thumbnail-preview';
					preview.setAttribute('aria-hidden', 'true');
					if (pdfDocument) {
						pdfDocument.thumbnail(index, preview).catch(showRenderError);
					} else {
						const clone = sheet.cloneNode(true);
						clone.inert = true;
						preview.append(clone);
					}
					button.append(preview, String(index + 1));
					button.addEventListener('click', () => selectPage(index + 1, true));
					thumbnails.append(button);
				}
			}
			thumbnails.hidden = !thumbnails.hidden;
			event.currentTarget.setAttribute('aria-expanded', String(!thumbnails.hidden));
			localStorage.setItem('document-viewer-thumbnails-open', String(!thumbnails.hidden));
			selectPage(currentPage, false);
		});
		if (localStorage.getItem('document-viewer-thumbnails-open') === 'true') {
			document.getElementById('document-pages-toggle').click();
		}
		status.hidden = true;
		document.querySelector('.document-viewer-toolbar').hidden = false;
		resizePages();
		const visiblePages = new Map();
		observer = new IntersectionObserver(entries => {
			for (const entry of entries) {
				if (entry.isIntersecting && pdfDocument) pdfDocument.render(Number(entry.target.dataset.page) - 1, scale).catch(showRenderError);
				if (entry.isIntersecting) visiblePages.set(entry.target, entry.intersectionRatio);
				else visiblePages.delete(entry.target);
			}
			const visible = Array.from(visiblePages).sort((left, right) => right[1] - left[1]);
			if (visible.length && !visible.some(([sheet, ratio]) => Number(sheet.dataset.page) === currentPage && ratio === visible[0][1])) {
				selectPage(Number(visible[0][0].dataset.page), false);
			}
		}, { root: pageContainer, threshold: [0, 0.25, 0.5, 0.75, 1] });
		for (const sheet of sheets) observer.observe(sheet);
		// await window.loadEmbeddedImageActions(file, pages, pdfDocument, controller.signal);
		await window.loadOcrLayers(file, pages, images, pdfDocument, controller.signal);
		if (parameters.has('keyword') && requestedPage <= pages.length) {
			if (pdfDocument) await pdfDocument.render(requestedPage - 1, scale);
			assertCurrent();
			const imageNumber = Number(parameters.get('image'));
			const target = imageNumber > 0
				? pages[requestedPage - 1].querySelector(`[data-ocr-image="${imageNumber}"]`)
				: pages[requestedPage - 1];
			if (target) selectKeyword(target);
		}
	} catch (error) {
		if (!controller.signal.aborted) {
			status.textContent = error.message;
			console.error(`[DocumentViewer] open-failed | message=${error.message}`);
		}
	}
})();
