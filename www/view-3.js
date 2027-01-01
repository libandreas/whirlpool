let uiZoomFactor = 1;


(() => {
	const zoomOut = document.getElementById('ui-zoom-out');
	const zoomIn = document.getElementById('ui-zoom-in');
	const zoomValue = document.getElementById('ui-zoom-value');
	let percentage = 100;

	function applyZoom() {
		uiZoomFactor = percentage / 100;
		document.documentElement.style.setProperty('--ui-zoom', String(uiZoomFactor));
		document.documentElement.toggleAttribute('data-ui-zoom', percentage !== 100);
		zoomValue.value = `${percentage}%`;
		zoomOut.disabled = percentage === 50;
		zoomIn.disabled = percentage === 150;
		requestAnimationFrame(() => {
			window.dispatchEvent(new Event('resize'));
		});
	}

	try {
		const savedPercentage = Number(localStorage.getItem('ceres-ui-zoom'));
		if (savedPercentage >= 50 && savedPercentage <= 150 && savedPercentage % 10 === 0) {
			percentage = savedPercentage;
		}
	} catch (error) {
		console.warn(`[UI Zoom] Could not restore zoom: ${error.message}`);
	}
	applyZoom();

	for (const [button, step] of [[zoomOut, -10], [zoomIn, 10]]) {
		button.addEventListener('click', () => {
			const previousPercentage = percentage;
			percentage = Math.min(150, Math.max(50, percentage + step));
			applyZoom();
			zoomOut.disabled = true;
			zoomIn.disabled = true;
			try {
				localStorage.setItem('ceres-ui-zoom', String(percentage));
			} catch (error) {
				percentage = previousPercentage;
				applyZoom();
				trigger_error((greekUI ? `Δεν ήταν δυνατή η αποθήκευση του μεγέθους προβολής. ${error.message}` : `Could not save UI zoom: ${error.message}`));
			} finally {
				zoomOut.disabled = percentage === 50;
				zoomIn.disabled = percentage === 150;
			}
		});
	}
})();

function isPanelOpen(panel) {
	return !!panel && (panel.style.display === 'block' || panel.classList.contains('open'));
}

let pageScrollBeforePanel = 0;

function closeMenuPanelUI() {
	close_menu_new();
	document.getElementById('nav').classList.remove('open');
	document.getElementById('menud').setAttribute('aria-expanded', 'false');
	if (isPanelOpen(document.getElementById('settingsdiv'))) {
		document.getElementById('menud').style.display = 'none';
		document.getElementById('menux').style.display = 'block';
	}
}

window.addEventListener('load', () => {
	const menuButton = document.getElementById('menud');
	const closeButton = document.getElementById('menux');
	const menu = document.getElementById('nav');
	menuButton.addEventListener('click', () => {
		closeSettingsPanelUI();		open_menu_new();
		menu.classList.add('open');
		menuButton.setAttribute('aria-expanded', 'true');
		closeButton.focus({ preventScroll: true });
	});
	closeButton.addEventListener('click', () => {
		closeSettingsPanelUI();
		closeMenuPanelUI();
		menuButton.focus({ preventScroll: true });
	});
	document.getElementById('mobile-block').addEventListener('click', () => {
		closeMenuPanelUI();
		menuButton.focus({ preventScroll: true });
	});
	document.querySelector('.pdf-source-actions').addEventListener('click', event => {
		if (!event.target.closest('#menud, #menux')) closeMenuPanelUI();
		if (event.target.closest('#open-pdf-file-button, #open-pdf-folder-button')) {
			closeSettingsPanelUI();		}
	});
	menu.querySelectorAll('[data-source-action]').forEach(button => {
		button.addEventListener('click', () => {
			closeMenuPanelUI();
			document.getElementById(button.dataset.sourceAction).click();
		});
	});
	document.querySelectorAll('#nav .menu-coming-soon, .pdf-source-actions .menu-coming-soon').forEach(button => {
		button.addEventListener('click', () => trigger_notice((greekUI ? 'Υπό ανάπτυξη' : 'Under Construction')));
	});
	document.addEventListener('keydown', event => {
		if (event.key === 'Escape' && isPanelOpen(menu)) {
			closeMenuPanelUI();
			menuButton.focus({ preventScroll: true });
		}
	});
});

function closeSettingsPanelUI() {
	const panel = document.getElementById('settingsdiv');
	if (!isPanelOpen(panel)) return false;
	panel.style.display = 'none';
	panel.classList.remove('open');
	closeMenuPanelUI();
	document.getElementById('menux').setAttribute('aria-controls', 'nav');
	document.getElementById('menux').setAttribute('aria-label', (greekUI ? 'Κλείσιμο μενού' : 'Close menu'));
	document.getElementById('menux').title = (greekUI ? 'Κλείσιμο μενού' : 'Close menu');
	window.scrollTo({ top: pageScrollBeforePanel, behavior: 'instant' });
	return true;
}

function openSettingsPanelUI() {
	if (typeof window.acquireVsCodeApi === 'function' || window.vscode || window.isJetBrainsWebview) {
		document.querySelector('.settings-section.not-in-vscode').hidden = true;
	}
	const panel = document.getElementById('settingsdiv');
	if (!panel) return false;
	if (isPanelOpen(panel)) return true;
	closeMenuPanelUI();	pageScrollBeforePanel = window.scrollY;
	panel.style.display = 'block';
	panel.classList.add('open');
	document.getElementById('menud').style.display = 'none';
	const closeButton = document.getElementById('menux');
	closeButton.style.display = 'block';
	closeButton.setAttribute('aria-controls', 'settingsdiv');
	closeButton.setAttribute('aria-label', (greekUI ? 'Κλείσιμο ρυθμίσεων' : 'Close settings'));
	closeButton.title = (greekUI ? 'Κλείσιμο ρυθμίσεων' : 'Close settings');
	closeButton.focus({ preventScroll: true });
	window.scrollTo({ top: 0, behavior: 'instant' });
	document.dispatchEvent(new Event('settings-opened'));
	return true;
}

function applyRuntimeVisibility() {
	const isBrowser = ['http:', 'https:', 'file:'].includes(window.location.protocol);
	document.querySelectorAll('.not-in-browser').forEach((element) => { element.style.display = isBrowser ? 'none' : ''; });
	document.querySelectorAll('.only-in-browser').forEach((element) => { element.style.display = isBrowser ? '' : 'none'; });
}

window.openSettingsPanelUI = openSettingsPanelUI;
window.closeSettingsPanelUI = closeSettingsPanelUI;

window.addEventListener('load', () => {
	const pdfFileInput = document.getElementById('pdf-file-input');
	const progress = document.getElementById('document-progress');
	const progressFill = document.getElementById('document-progress-fill');
	const progressLabel = document.getElementById('document-progress-label');
	let processing = false;
	let modelStatus = window.contentEmbeddingModelStatus?.status === 'model-ready' ? null : window.contentEmbeddingModelStatus;
	let lastProgress = [];
	let overallProgress = { percentage: 100, unknown: false, finished: true, failed: 0 };
	let progressTimer = 0;
	let progressClosed = false;
	let progressRevision = 0;
	let searchProgress = null;
	document.addEventListener('pdf-search-progress', ({ detail }) => {
		searchProgress = detail;
		setProgress(...lastProgress);
	});
	const processingButton = document.getElementById('refresh-indexing-button');
	processingButton.addEventListener('click', async () => {
		processingButton.disabled = true;
		closeMenuPanelUI();
		try {
			await window.runPdfCommand('refresh-indexing');
		} finally {
			processingButton.disabled = false;
		}
	});
	window.runPdfCommand('read-processing-state');
	document.addEventListener('pdf-batch-complete', () => {
		progressRevision++;
		processing = false;
		overallProgress = { ...overallProgress, percentage: 100, unknown: false, finished: true };
		setProgress();
	});

	function setProgress(current = 1, total = 1, label) {
		lastProgress = [current, total, label];
		if (modelStatus) {
			const model = modelStatus.model || (modelStatus.language ? `FastText ${modelStatus.language}` : 'FastText');
			if (modelStatus.status === 'downloading-model') label = `${greekUI ? 'Λήψη' : 'Downloading'} ${model}${modelStatus.total ? ` ${Math.floor(modelStatus.current / modelStatus.total * 100)}%` : ''}`;
			else if (modelStatus.status === 'model-error') label = (greekUI ? `Το μοντέλο ${model} δεν είναι διαθέσιμο` : `${model} unavailable`);
			else label = (greekUI ? `Φόρτωση ${model}` : `Loading ${model}`);
		}
		let { percentage, unknown, finished } = overallProgress;
		const loadingModel = modelStatus?.status === 'loading-model' || label?.startsWith((greekUI ? 'Φόρτωση OCR ' : 'Loading OCR '));
		if (loadingModel) unknown = true;
		if (modelStatus?.status === 'downloading-model') {
			unknown = !modelStatus.total;
			percentage = modelStatus.total ? Math.min(100, modelStatus.current / modelStatus.total * 100) : 0;
		}
		if (!modelStatus && finished) label = (greekUI ? 'Η επεξεργασία ολοκληρώθηκε' : 'Process Complete');
		progress.classList.toggle('indeterminate', unknown);
		progressFill.style.width = unknown ? '' : `${percentage}%`;
		progressLabel.textContent = label || (processing ? (greekUI ? `${current} από ${total}` : `${current} of ${total}`) : (greekUI ? 'Η επεξεργασία ολοκληρώθηκε' : 'Process Complete'));
		progressLabel.title = modelStatus?.error || `${unknown ? (greekUI ? 'Υπολογισμός όγκου εργασίας' : 'Estimating total work') : (greekUI ? `Συνολική πρόοδος ${percentage.toFixed(1).replace(".", ",")}%` : `Overall ${percentage.toFixed(1)}%`)} | ${progressLabel.textContent}`;
		if (loadingModel) progressLabel.title = progressLabel.textContent;
		if (unknown) progress.removeAttribute('aria-valuenow');
		else progress.setAttribute('aria-valuenow', String(Math.round(percentage)));
		progress.setAttribute('aria-valuetext', unknown ? (greekUI ? 'Υπολογισμός όγκου εργασίας' : 'Estimating total work') : (greekUI ? `Συνολική πρόοδος ${percentage.toFixed(1).replace(".", ",")}%` : `Overall ${percentage.toFixed(1)}%`));
		if (searchProgress && !modelStatus && !loadingModel) {
			progressLabel.textContent = searchProgress.label;
			progressLabel.title = searchProgress.label;
			progress.setAttribute('aria-valuetext', searchProgress.label);
		}
	}

	async function readOverallProgress() {
		const readRevision = progressRevision;
		let database;
		try {
			database = await new Promise((resolve, reject) => {
				const request = indexedDB.open('ceres-pdf-search', searchText.databaseVersion);
				request.onupgradeneeded = () => request.transaction.abort();
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(request.error);
			});
			const snapshot = await new Promise((resolve, reject) => {
				const stores = ['documentText', 'pageText', 'ocrText', 'processingState'];
				if (window.contentEmbeddings) stores.push('embeddingState');
				const transaction = database.transaction(stores);
				const documents = transaction.objectStore('documentText').getAll();
				const state = transaction.objectStore('processingState').get('current');
				const selection = transaction.objectStore('processingState').get('active-selection');
				const ocrProgress = transaction.objectStore('processingState').get('ocr-progress');
				const embeddingProgress = transaction.objectStore('processingState').get('embedding-progress');
				const embeddings = window.contentEmbeddings && transaction.objectStore('embeddingState').getAll();
				const pages = [], recognized = [];
				for (const name of ['pageText', 'ocrText']) {
					const request = transaction.objectStore(name).openCursor();
					request.onsuccess = () => {
						const cursor = request.result;
						if (!cursor) return;
						const { documentHash, contentRevision, pageNumber, imageNumber, imageCount, pipelineComplete, status } = cursor.value;
						(name === 'pageText' ? pages : recognized).push({ documentHash, contentRevision, pageNumber, imageNumber, imageCount, pipelineComplete, status });
						cursor.continue();
					};
				}
				transaction.oncomplete = () => resolve({ documents: documents.result, state: state.result || {}, selection: selection.result || [],
					pages, recognized, embeddings: embeddings?.result, ocr: ocrProgress.result, embedding: embeddingProgress.result });
				transaction.onabort = () => reject(transaction.error);
			});
			if (progressClosed || readRevision !== progressRevision) return;
			const { state, ocr, embedding } = snapshot;
			const selected = new Set(snapshot.selection);
			const records = snapshot.documents.filter(record => selected.has(record.hash) &&
				(!state.busy && !state.preparing || record.progressBatch === state.batchId));
			const known = records.filter(record => record.pageCount > 0);
			const estimatedPages = known.length ? known.reduce((sum, record) => sum + record.pageCount, 0) / known.length : 1;
			let completed = 0, total = 0;
			for (const record of records) {
				const pageCount = record.pageCount || estimatedPages;
				total += pageCount;
				if (record.done || record.failed) { completed += pageCount; continue; }
				for (const page of snapshot.pages.filter(row => row.documentHash === record.hash && row.contentRevision === record.contentRevision)) {
					if (page.pipelineComplete) { completed++; continue; }
					const recognized = snapshot.recognized.filter(row => row.documentHash === record.hash && row.contentRevision === record.contentRevision && row.pageNumber === page.pageNumber && row.status === 'complete');
					const hasOcr = page.imageCount > 0;
					let ocrFraction = 0;
					if (hasOcr) {
						ocrFraction = recognized.length / page.imageCount;
						if (ocr?.documentHash === record.hash && ocr.contentRevision === record.contentRevision && ocr.pageNumber === page.pageNumber) {
							ocrFraction = Math.max(ocrFraction, (ocr.current - 1 + (ocr.percentage || 0) / 100) / page.imageCount);
						}
					}
					if (!window.contentEmbeddings) {
						completed += hasOcr ? 0.2 + 0.8 * Math.min(1, ocrFraction) : 1;
						continue;
					}
					const targets = [{ source: 'pdfjs', segment: page.pageNumber }, ...recognized.map(row => ({ source: 'ocr', segment: row.imageNumber }))];
					let embeddingFraction = 0;
					for (const target of targets) {
						const saved = snapshot.embeddings.find(row => row.documentHash === record.hash && row.contentRevision === record.contentRevision && row.source === target.source && row.segment === target.segment);
						if (saved?.complete) embeddingFraction++;
						else if (embedding?.documentHash === record.hash && embedding.contentRevision === record.contentRevision && embedding.source === target.source && embedding.segment === target.segment) {
							embeddingFraction += embedding.total ? Math.min(1, embedding.current / embedding.total) : 0;
						}
					}
					completed += (hasOcr ? 0.2 + 0.5 * Math.min(1, ocrFraction) : 0.4) + (hasOcr ? 0.3 : 0.6) * embeddingFraction / targets.length;
				}
			}
			const finished = !state.busy && !state.preparing && records.every(record => record.done || record.failed);
			overallProgress = { percentage: finished ? 100 : total ? Math.min(99.9, completed / total * 100) : 0,
				unknown: !finished && !known.length && Boolean(state.busy || state.preparing),
				finished, failed: records.filter(record => record.failed).length };
			setProgress(...lastProgress);
		} catch (error) {
			console.error(`[PDFViewer] progress-read-failed | message=${error.message}`);
		} finally {
			database?.close();
			if (!progressClosed) progressTimer = setTimeout(readOverallProgress, 750);
		}
	}
	readOverallProgress();
	window.addEventListener('pagehide', () => { progressClosed = true; clearTimeout(progressTimer); });
	document.addEventListener('pdf-embedding-model-progress', ({ detail }) => {
		modelStatus = detail.status === 'model-ready' ? null : detail;
		setProgress(...lastProgress);
	});

	applyRuntimeVisibility();
	const toleranceInput = document.getElementById('pdf-tolerance-input');
	const toleranceMinimum = Number(toleranceInput.min);
	const toleranceMaximum = Number(toleranceInput.max);
	const toleranceControl = document.getElementById('pdf-tolerance-control');
	toleranceInput.addEventListener('input', () => {
		const fraction = (Number(toleranceInput.value) - toleranceMinimum) / (toleranceMaximum - toleranceMinimum);
		toleranceControl.style.setProperty('--tolerance', fraction);
		toleranceControl.style.setProperty('--tolerance-color', `hsl(${20 + fraction * 180} 65% 78%)`);
		document.getElementById('pdf-tolerance-value').value = Number(toleranceInput.value).toLocaleString(document.documentElement.lang, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
	});
	toleranceInput.addEventListener('pointerdown', event => {
		event.preventDefault();
		toleranceInput.focus();
		toleranceInput.setPointerCapture(event.pointerId);
		const bounds = toleranceInput.getBoundingClientRect();
		toleranceInput.value = String(Math.max(toleranceMinimum, Math.min(toleranceMaximum, toleranceMinimum + (toleranceMaximum - toleranceMinimum) * (event.clientX - bounds.left) / bounds.width)));
		toleranceInput.dispatchEvent(new Event('input'));
	});
	toleranceInput.addEventListener('pointermove', event => {
		if (!toleranceInput.hasPointerCapture(event.pointerId)) return;
		const bounds = toleranceInput.getBoundingClientRect();
		toleranceInput.value = String(Math.max(toleranceMinimum, Math.min(toleranceMaximum, toleranceMinimum + (toleranceMaximum - toleranceMinimum) * (event.clientX - bounds.left) / bounds.width)));
		toleranceInput.dispatchEvent(new Event('input'));
	});
	document.addEventListener('pdf-indexing-warning', ({ detail }) => {
		console.warn(`[PDFSearch] event=pdf-indexing-warning | message=${detail.message}`);
	});
	setProgress();
	document.addEventListener('pdf-ocr-progress', ({ detail }) => {
		processing = true;
		const fraction = (detail.percentage || 0) / 100;
		const label = detail.status === 'downloading-model'
			? `${greekUI ? 'Λήψη' : 'Downloading'} OCR ${detail.languages}${detail.percentage !== null ? ` ${detail.percentage}%` : ''}`
			: detail.status !== 'recognizing text' ? (greekUI ? `Φόρτωση OCR ${detail.languages}` : `Loading OCR ${detail.languages}`)
			: detail.pageNumber ? `OCR · ${greekUI ? 'Σελίδα' : 'Page'} ${detail.pageNumber}${detail.total > 1 ? ` · ${greekUI ? 'Εικόνα' : 'Image'} ${detail.current}/${detail.total}` : ''} (${detail.percentage || 0}%)` : `OCR ${detail.languages}…`;
		setProgress(detail.total ? detail.current - 1 + fraction : 0, detail.total, label);
	});
	document.addEventListener('pdf-embedding-progress', ({ detail }) => {
		processing = true;
		const percentage = detail.total ? Math.round(detail.current / detail.total * 100) : 100;
		const label = detail.generating ? (greekUI ? `Δημιουργία διανυσμάτων ${percentage}%` : `Create embeddings ${percentage}%`) : (greekUI ? 'Δημιουργία ευρετηρίου' : 'Indexing');
		setProgress(detail.total ? detail.current : 1, detail.total || 1, detail.pageNumber ? (greekUI ? `${label} · Σελίδα ${detail.pageNumber}` : `${label} · Page ${detail.pageNumber}`) : label);
	});

	document.addEventListener('click', async event => {
		const button = event.target.closest('.pdf-open-file-trigger');
		if (!button) return;
		if (window.desktopPlatform !== 'linux' && window.desktopPlatform !== 'darwin') {
			pdfFileInput.click();
			return;
		}
		button.disabled = true;
		try {
			const files = await window.showOpenFilePicker({ multiple: true });
			if (files.length) await window.runPdfCommand('open-files', { files });
		} catch (error) {
			if (error.name !== 'AbortError') trigger_error(error);
		} finally {
			button.disabled = false;
		}
	});
	function captureExplorerPaths(files) {
		const bridge = window.chrome?.webview;
		if (!window.hostStdio || !bridge) return;
		for (const file of files) {
			const id = 'whirlpool-file-path:' + crypto.randomUUID();
			file.explorerPath = new Promise(resolve => {
				function finish(path, reason) {
					clearTimeout(timer);
					bridge.removeEventListener('message', receive);
					if (!path) console.warn(`[Explorer] file=${JSON.stringify(file.name)} | path unavailable: ${reason}`);
					resolve(path);
				}
				function receive(event) {
					if (event.data?.id === id) finish(event.data.path, 'WebView2 returned no filesystem path');
				}
				const timer = setTimeout(() => finish('', 'no response from the Windows host'), 5000);
				bridge.addEventListener('message', receive);
				try { bridge.postMessageWithAdditionalObjects(id, [file]); }
				catch (error) { finish('', error.message); }
			});
		}
	}
	pdfFileInput.addEventListener('change', () => {
		const files = Array.from(pdfFileInput.files);
		captureExplorerPaths(files);
		if (files.length) window.runPdfCommand('open-files', { files });
		pdfFileInput.value = '';
	});
	document.addEventListener('paste', event => {
		const files = Array.from(event.clipboardData.files);
		captureExplorerPaths(files);
		if (!files.length) return;
		event.preventDefault();
		window.runPdfCommand('open-files', { files });
	});

	const dropScreen = document.getElementById('drop-screen');
	document.body.addEventListener('dragenter', (event) => {
		if (document.documentElement.classList.contains('image-move-dragging')) return;
		event.preventDefault();
		dropScreen?.classList.add('on');
	});
	document.body.addEventListener('dragover', (event) => {
		if (document.documentElement.classList.contains('image-move-dragging')) return;
		event.preventDefault();
	});
	document.body.addEventListener('dragleave', (event) => {
		if (document.documentElement.classList.contains('image-move-dragging')) return;
		if (event.relatedTarget === null || !document.body.contains(event.relatedTarget)) dropScreen?.classList.remove('on');
	});
	window.addEventListener('desktop-files-available', () => dropScreen?.classList.remove('on'));
	document.body.addEventListener('drop', (event) => {
		event.preventDefault();
		dropScreen?.classList.remove('on');
		if (document.documentElement.classList.contains('image-move-dragging')) return;
		const files = [];
		let unsupportedFolder = false;
		for (const item of event.dataTransfer.items) {
			if (item.kind !== 'file') continue;
			try {
				const entry = item.webkitGetAsEntry?.();
				const file = item.getAsFile();
				if (!entry?.isDirectory) {
					if (file) files.push(file);
					continue;
				}
				if (!window.desktopPlatform) {
					unsupportedFolder = true;
					continue;
				}
				// GTK consumes native drops before the DOM. WebView2 supplies the
				// top-level File object only during the trusted drop event.
				if (window.desktopPlatform === 'windows' && event.isTrusted && file) {
					window.chrome.webview.postMessageWithAdditionalObjects('desktop-folder-drop', [file]);
				} else {
					throw new Error(greekUI ? 'Δεν ήταν δυνατή η λήψη του φακέλου. Επίλεξε «Σύνδεση φακέλου».' : 'Could not receive the folder. Use Connect Folder.');
				}
			} catch (error) {
				document.dispatchEvent(new CustomEvent('pdf-document-error', { detail: { message: error.message } }));
			}
		}
		if (unsupportedFolder) trigger_notice(greekUI
			? 'Η μεταφορά φακέλων με σύρσιμο υποστηρίζεται μόνο στην εφαρμογή για υπολογιστές.'
			: 'Dragging and dropping folders is supported only in the desktop app.');
		captureExplorerPaths(files);
		if (files.length) window.runPdfCommand('open-files', { files });
	});
	if ('launchQueue' in window) {
		launchQueue.setConsumer(async (launchParams) => {
			const files = await Promise.all(launchParams.files.map(handle => handle.getFile()));
			if (files.length) window.runPdfCommand('open-files', { files });
		});
	}

	document.getElementById('clear-active-document-button').addEventListener('click', (event) => {
		event.preventDefault();
		closeMenuPanelUI();
		window.runPdfCommand('clear-active');
	});

	document.addEventListener('pdf-parser-start', () => {
		processing = true;
		setProgress(0, 0, (greekUI ? 'Επεξεργασία…' : 'Processing…'));
	});
	document.addEventListener('pdf-parser-progress', ({ detail }) => {
		setProgress(detail.currentPage || 0, detail.totalPages || 0, detail.status);
	});
	document.addEventListener('pdf-parser-complete', ({ detail }) => {
		processing = true;
		setProgress(detail.record.pageCount, detail.record.pageCount, (greekUI ? 'Ανάλυση εγγράφου…' : 'Parsing…'));
		console.log(`[PDFViewer] ready | filename=${detail.record.filename} | cached=${detail.fromCache} | pages=${detail.record.pageCount}`);
	});
	document.addEventListener('pdf-document-restored', ({ detail }) => {
		if (processing) return;
		processing = false;
		setProgress();
	});
	document.addEventListener('pdf-document-empty', ({ detail }) => {
		processing = false;
		setProgress();
	});
	document.addEventListener('active-document-cleared', () => {
		processing = false;
		setProgress();
	});
	for (const name of ['pdf-document-error', 'active-document-clear-error', 'pdf-database-delete-error']) {
		document.addEventListener(name, ({ detail }) => {
			processing = false;
			setProgress(0, 0, detail.message);
		});
	}
	document.addEventListener('pdf-database-deleted', () => {
		processing = false;
		setProgress();
	});

	document.getElementById('settings-button').addEventListener('click', (event) => {
		event.preventDefault();
		if (!closeSettingsPanelUI()) openSettingsPanelUI();
	});
	document.addEventListener('keydown', (event) => {
		if (event.key === 'Escape') {
			closeSettingsPanelUI();		}
	});
	if (new URLSearchParams(window.location.search).get('open') === 'settings') {
		openSettingsPanelUI();
		const url = new URL(window.location.href);
		url.searchParams.delete('open');
		window.history.replaceState({}, '', url.toString());
	}
});

let pendingLanguagePage;

function openLanguagePage() {
	if (!pendingLanguagePage || window.pdfProcessingState?.preparing || window.pdfProcessingState?.busy) return;
	location.replace(pendingLanguagePage);
	pendingLanguagePage = null;
}

document.addEventListener('pdf-processing-state', openLanguagePage);

async function applyInterfaceLanguage(preference) {
	const language = String(preference || 'auto').trim() || 'auto';
	if (window.desktopSaveLanguage && window.desktopInitialLanguage !== language) {
		await window.desktopSaveLanguage(language);
		window.desktopInitialLanguage = language;
	}
	const useGreek = language === 'auto'
		? (window.desktopAutoGreek ?? /^el([-_]|$)/i.test(navigator.language))
		: /^el([-_]|$)/i.test(language);
	pendingLanguagePage = null;
	if (useGreek === greekUI) return;
	const url = new URL(location.href);
	const page = /\/index-mobile-3(?:-el)?\.html$/.test(url.pathname) ? 'index-mobile-3' : 'index';
	url.pathname = new URL(`${page}${useGreek ? '-el' : ''}.html`, url).pathname;
	pendingLanguagePage = url.href;
	openLanguagePage();
	if (pendingLanguagePage) {
		trigger_notice(greekUI ? 'Η γλώσσα θα αλλάξει μόλις ολοκληρωθεί η επεξεργασία των αρχείων.' : 'The language will change when file processing finishes.');
	}
}

document.addEventListener('settings-opened', async () => {
	const languageSelect = document.getElementById('chat-language');
	languageSelect.disabled = true;
	try {
		const storedLanguage = await getStorageData('.skia/language.txt');
		const language = String(storedLanguage || 'auto').trim();
		if (!Array.from(languageSelect.options).some((option) => option.value === language)) {
			languageSelect.add(new Option(language, language));
		}
		languageSelect.value = language;
		languageSelect.dataset.savedValue = language;
		languageSelect.disabled = false;
		languageSelect.removeAttribute('title');
	} catch (error) {
		languageSelect.title = String(error.message || error);
		console.error(`[PDFSettings] preferences-load-failed | message=${error.message}`);
	} finally {
		languageSelect.disabled = false;
	}
});

window.addEventListener('load', () => {
	const languageSelect = document.getElementById('chat-language');
	const browserLanguage = navigator.language.replace(/_/g, '-');
	const automatic = greekUI ? 'Αυτόματη επιλογή' : 'Auto-detect';
	const autoGreek = window.desktopAutoGreek ?? /^el([-_]|$)/i.test(browserLanguage);
	const menuLanguage = new Intl.DisplayNames([document.documentElement.lang], { type: 'language' }).of(autoGreek ? 'el' : 'en');
	languageSelect.querySelector('option[value="auto"]').textContent = `${automatic} (${greekUI ? 'μενού' : 'menus'}: ${menuLanguage})`;
	languageSelect.addEventListener('change', async () => {
		const previousLanguage = languageSelect.dataset.savedValue || 'auto';
		const language = languageSelect.value;
		languageSelect.disabled = true;
		try {
			await setStorageData('.skia/language.txt', language);
			try {
				await applyInterfaceLanguage(language);
			} catch (error) {
				await setStorageData('.skia/language.txt', previousLanguage);
				throw error;
			}
			languageSelect.dataset.savedValue = language;
			languageSelect.removeAttribute('title');
			document.dispatchEvent(new CustomEvent('pdf-settings-changed', { detail: { setting: 'language' } }));
			console.log(`[PDFSettings] language-saved | value=${language}`);
		} catch (error) {
			languageSelect.value = previousLanguage;
			languageSelect.title = String(error.message || error);
			trigger_error(languageSelect.title);
			console.error(`[PDFSettings] language-save-failed | message=${error.message}`);
		} finally {
			languageSelect.disabled = false;
		}
	});
});

document.addEventListener('DOMContentLoaded', async () => {
	try {
		await applyInterfaceLanguage(await getStorageData('.skia/language.txt'));
	} catch (error) {
		console.error(`[PDFSettings] interface-language-load-failed | message=${error.message || error}`);
		trigger_error(String(error.message || error));
	}
}, { once: true });



