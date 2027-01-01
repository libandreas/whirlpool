(() => {
	const container = document.querySelector('.pdf-search-results');
	const progressRow = document.querySelector('.document-progress-row');
	const initialCaption = container.querySelector('.pdf-search-empty-state span');
	container.dataset.emptyMessage = initialCaption.dataset.emptyMessage || initialCaption.textContent.trim();
	const input = document.getElementById('pdf-search-input');
	const icon = document.getElementById('pdf-search-input-icon');
	const similarityInput = document.getElementById('pdf-tolerance-input');
	const advanced = Boolean(window.contentEmbeddings);
	if (!advanced) {
		document.getElementById('view-raw-parser-setting').closest('.settings-section').remove();
	}
	const activeDocuments = new Map();
	document.addEventListener('pdf-explorer-path', ({ detail: hash }) => {
		const active = activeDocuments.get('user:' + hash);
		if (active) renderDocument(active.record);
	});
	const pendingPages = new Map();
	let searchController = null;
	let thresholdTimer;
	let worker = null;
	let revision = 0;
	let submittedQuery = '';
	let workerBusy = false;
	let rendering = false;
	let warnOnEmpty = false;
	let searchFailed = false;
	let searchUsage = null;
	let scrollToSearchResult = false;
	let searchScrollFrame = 0;
	let lastSearchKeyword = null;
	let documentReadRevision = 0;
	// Optional search UI memory: restore fields without starting a search.
	const savedSearch = window.searchUiMemory?.read();
	if (savedSearch) {
		input.value = savedSearch.input;
		submittedQuery = savedSearch.query;
		similarityInput.value = savedSearch.threshold;
		window.addEventListener('load', () => similarityInput.dispatchEvent(new Event('input')), { once: true });
	}

	function updateSearchStatus() {
		const busy = Boolean(searchController && (workerBusy || rendering || pendingPages.size));
		icon.classList.toggle('searching', busy);
		if (!busy && warnOnEmpty && searchController) {
			warnOnEmpty = false;
			if (!searchFailed) {
				if (!container.querySelector('.document-keyword')) trigger_warning((greekUI ? 'Δεν βρέθηκαν αποτελέσματα.' : 'No results found.'));
				else checkUserReviewPrompt().catch(error => {
					console.error(`[PDFSearch] review-prompt-failed | message=${error.message}`);
				});
			}
		}
	}

	function stopSearchScroll() {
		scrollToSearchResult = false;
		cancelAnimationFrame(searchScrollFrame);
		searchScrollFrame = 0;
		lastSearchKeyword = null;
	}

	function followSearchResults() {
		if (!scrollToSearchResult || !lastSearchKeyword?.isConnected || searchScrollFrame) return;
		let previousTime = 0;
		function animate(time) {
			searchScrollFrame = 0;
			if (!scrollToSearchResult || !lastSearchKeyword?.isConnected) return;
			if (document.querySelector('#settingsdiv.open')) return;
			const remaining = Math.min(
				lastSearchKeyword.getBoundingClientRect().bottom + 24 - progressRow.getBoundingClientRect().top,
				document.scrollingElement.scrollHeight - window.innerHeight - window.scrollY);
			if (remaining <= 1) return;
			const elapsed = previousTime ? Math.min(time - previousTime, 64) : 16;
			previousTime = time;
			window.scrollBy({ top: Math.min(remaining, Math.max(1, remaining * (1 - Math.exp(-elapsed / 120)))), behavior: 'instant' });
			searchScrollFrame = requestAnimationFrame(animate);
		}
		searchScrollFrame = requestAnimationFrame(animate);
	}

	window.addEventListener('wheel', event => { if (event.deltaY) stopSearchScroll(); }, { passive: true });
	window.addEventListener('touchstart', stopSearchScroll, { passive: true });
	window.addEventListener('pointerdown', event => {
		if (event.pointerType !== 'mouse') return;
		if (event.button === 1 || event.clientX >= document.documentElement.clientWidth) stopSearchScroll();
	});

	function canPreviewFile(record) {
		return ['mammoth', 'jsdoc', 'webodf', 'pdfjs', 'sheetjs', 'image', 'web-ppt', 'odp'].includes(record.parser) || record.type?.startsWith('image/') || ['application/pdf', 'text/plain',
			'image/png', 'image/jpeg', 'image/gif', 'image/bmp', 'image/webp',
			'image/avif', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon'].includes(record.type);
	}

	function documentViewerUrl(record, pageNumber, keyword = '', imageNumber = null, start = null, end = null) {
		const url = new URL('view.html', document.baseURI);
		if (greekUI) url.searchParams.set('lang', 'el');
		if (record.source === 'project') {
			url.searchParams.set('folderId', record.folderId);
			url.searchParams.set('path', record.relativePath);
		} else {
			url.searchParams.set('hash', record.hash);
		}
		if (pageNumber > 0 && record.parser !== 'image' && !record.type?.startsWith('image/')) url.searchParams.set(record.parser === 'sheetjs' ? 'sheet' : 'page', pageNumber);
		if (pageNumber > 0 && keyword) url.searchParams.set('keyword', keyword);
		if (pageNumber > 0 && imageNumber > 0) url.searchParams.set('image', imageNumber);
		if (imageNumber > 0 && start != null && end != null) {
			url.searchParams.set('start', start);
			url.searchParams.set('end', end);
		}
		url.hash = url.searchParams.toString();
		url.search = '';
		return url.href;
	}

	async function openPdfSource(active, term = '', pageNumber = null, imageNumber = null, start = null, end = null) {
		if (!canPreviewFile(active.record)) return;
		if (active.record.previewOnly) {
			trigger_notice_for_access();
			return;
		}
		let pdfWindow;
		try {
			if (['mammoth', 'jsdoc', 'webodf', 'pdfjs', 'sheetjs', 'image', 'web-ppt', 'odp'].includes(active.record.parser) || active.record.type === 'application/pdf' || active.record.type?.startsWith('image/')) {
				const url = documentViewerUrl(active.record, pageNumber, term, imageNumber, start, end);
				window.open(url, '_blank', 'noopener');
				return;
			}
			pdfWindow = window.open('about:blank', '_blank');
			if (!pdfWindow) { trigger_error((greekUI ? 'Επιτρέψτε τα αναδυόμενα παράθυρα για να ανοίξετε το αρχικό αρχείο.' : 'Allow pop-ups to open the original file.')); return; }
			pdfWindow.opener = null;
			let url = active.sourceUrl;
			if (active.record.source === 'project') {
				const file = await window.pdfProjectAccess.read(active.record.hash);
				if (url) URL.revokeObjectURL(url);
				url = URL.createObjectURL(file);
				active.sourceUrl = url;
			}
			if (url) {
				try { const response = await fetch(url); if (!response.ok) url = null; }
				catch { url = null; }
			}
			if (!url) {
				if (active.record.source === 'project') throw new Error('Project file could not be opened.');
				url = URL.createObjectURL(await window.pdfSourceCache.read(active.record.hash));
				active.sourceUrl = url;
			}
			const isPdf = active.record.type === 'application/pdf' || active.record.parser === 'pdfjs';
			const fragment = isPdf ? (pageNumber ? `#page=${pageNumber}` : '')
				: term ? `#:~:text=${encodeURIComponent(term).replace(/-/g, '%2D')}` : '';
			const target = url + fragment;
			console.log(`[PDFViewer] open | hash=${active.record.hash} | page=${pageNumber || ''} | term=${JSON.stringify(term)} | target=${target}`);
			pdfWindow.location.replace(target);
		} catch (error) {
			pdfWindow?.close();
			const message = document.createElement('span');
			message.style.whiteSpace = 'pre-wrap';
			message.textContent = error.stack || (error.name ? `${error.name}: ${error.message}` : error.message) || String(error);
			console.error(`[Open Source] ${message.textContent}`);
			trigger_error(message.outerHTML);
		}
	}

	function updateResultsVisibility() {
		for (const active of activeDocuments.values()) {
			const hasResults = Boolean(active.tree.querySelector('.document-keyword'));
			active.tree.hidden = !hasResults;
			active.section.classList.toggle('has-search-results', hasResults);
		}
		container.classList.toggle('has-search-results', Boolean(container.querySelector('.document-keyword')));
	}

	async function renderPages() {
		if (rendering) return;
		rendering = true;
		try {
			while (pendingPages.size) {
				const [key, data] = pendingPages.entries().next().value;
				pendingPages.delete(key);
				const active = activeDocuments.get(data.viewKey);
				if (!active || data.id !== revision || data.threshold !== Number(similarityInput.value)) continue;
				let item = active.pages.get(data.pageNumber);
				if (!data.terms.length) {
					item?.remove();
					active.pages.delete(data.pageNumber);
					// Optional search UI memory.
					window.searchUiMemory?.savePage(active.record, data.pageNumber, []);
					updateResultsVisibility();
					continue;
				}
				if (data.type === 'results' && searchUsage && !searchUsage.allowed) {
					const usage = searchUsage;
					updateSearchStatus();
					usage.pending ??= checkUserUsage();
					usage.allowed = await usage.pending;
					if (searchUsage !== usage) continue;
					if (!usage.allowed) {
						stopWorker();
						stopSearchScroll();
						window.searchUiMemory?.clearResults();
						for (const document of activeDocuments.values()) {
							document.tree.replaceChildren();
							document.pages.clear();
						}
						updateResultsVisibility();
						return;
					}
					if (data.id !== revision || activeDocuments.get(data.viewKey) !== active || data.threshold !== Number(similarityInput.value) || pendingPages.has(key)) continue;
				}
				if (!item) {
					item = document.createElement('li');
					item.dataset.page = data.pageNumber;
					const heading = document.createElement('div');
					heading.className = 'document-keyword-heading';
					heading.textContent = data.pageNumber === 0 ? (greekUI ? 'Όνομα αρχείου' : 'Filename') : active.record.sheetNames
						? `${greekUI ? 'Φύλλο' : 'Sheet'} ${data.pageNumber} · ${active.record.sheetNames[data.pageNumber - 1]}` : `${active.record.presentationVersion ? (greekUI ? 'Διαφάνεια' : 'Slide') : (greekUI ? 'Σελίδα' : 'Page')} ${data.pageNumber}`;
					heading.hidden = data.pageNumber !== 0 && !active.record.sheetNames && !active.record.wordPaginationVersion && !active.record.presentationVersion &&
						active.record.type !== 'application/pdf' && active.record.parser !== 'pdfjs';
					const tags = document.createElement('div');
					tags.className = 'document-keywords';
					item.append(heading, tags);
					active.pages.set(data.pageNumber, item);
					const next = Array.from(active.tree.children).find(child => Number(child.dataset.page) > data.pageNumber);
					active.tree.insertBefore(item, next || null);
				}
				const tags = item.lastElementChild;
				const existing = new Map(Array.from(tags.children, tag => [tag.dataset.occurrence, tag]));
				const wanted = new Set(data.terms.map(result => result.id));
				for (const [term, tag] of existing) if (!wanted.has(term)) tag.remove();
				let count = 0;
				let addedSearchResults = false;
				for (const result of data.terms) {
					let tag = existing.get(result.id);
					if (!tag) {
						tag = document.createElement('span');
						tag.className = 'document-keyword';
						tag.dataset.occurrence = result.id;
						const sourceLink = document.createElement('a');
						sourceLink.className = 'document-keyword-source';
						sourceLink.target = '_blank';
						sourceLink.rel = 'noopener';
						const label = document.createElement('span');
						label.className = 'document-keyword-label';
						sourceLink.append(label);
						sourceLink.insertAdjacentHTML('beforeend', '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><path d="M9 2h5v5M14 2 7 9M6 3H3a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3"/></svg>');
						sourceLink.addEventListener('click', event => {
							event.preventDefault();
							openPdfSource(active, data.pageNumber !== 0 ? tag.dataset.sourceTerm : '', data.pageNumber || null,
								tag.dataset.source === 'ocr' ? Number(tag.dataset.segment) : null, tag.dataset.start, tag.dataset.end);
						});
						tag.append(sourceLink);
						tags.append(tag);
						if (searchController && data.type === 'results') {
							addedSearchResults = true;
							if (!lastSearchKeyword?.isConnected || (lastSearchKeyword.compareDocumentPosition(tag) & Node.DOCUMENT_POSITION_FOLLOWING)) lastSearchKeyword = tag;
						}
					}
					tag.dataset.sourceTerm = result.term;
					tag.dataset.before = result.before;
					tag.dataset.after = result.after;
					tag.dataset.start = result.start;
					tag.dataset.end = result.end;
					tag.dataset.source = result.source;
					if (result.segment !== undefined) tag.dataset.segment = result.segment;
					tag.querySelector('.document-keyword-label').textContent = result.term;
					const position = tags.children[count];
					if (position !== tag) tags.insertBefore(tag, position || null);
					const labels = { exact: (greekUI ? 'Ακριβής αντιστοίχιση' : 'Exact match'), compound: (greekUI ? 'Λέξεις με ή χωρίς κενό' : 'Joined or separated words'), abbreviation: (greekUI ? 'Συντομογραφία' : 'Abbreviated word'), prefix: (greekUI ? 'Αντιστοίχιση προθέματος' : 'Prefix match'),
						damerau: (greekUI ? 'Ορθογραφική αντιστοίχιση' : 'Spelling match'), trigram: (greekUI ? 'Παρόμοια ορθογραφία' : 'Similar spelling'), semantic: (greekUI ? 'Σημασιολογική ομοιότητα (FastText)' : 'FastText similarity') };
					tag.title = labels[result.match] + (result.allTermsOnPage ? (greekUI ? ' · Βρέθηκαν όλοι οι όροι αναζήτησης στη σελίδα' : ' · All search terms matched on this page') : '');
					const isPdf = active.record.type === 'application/pdf' || active.record.parser === 'pdfjs';
					const sourceLink = tag.querySelector('.document-keyword-source');
					if (!active.record.previewOnly && (isPdf || active.record.type?.startsWith('image/') || ['mammoth', 'jsdoc', 'webodf', 'sheetjs', 'image', 'web-ppt', 'odp'].includes(active.record.parser))) {
						sourceLink.href = documentViewerUrl(active.record, data.pageNumber, result.term, result.source === 'ocr' ? result.segment : null, result.start, result.end);
					} else if (canPreviewFile(active.record)) sourceLink.href = data.pageNumber === 0 ? active.sourceUrl || '#' : active.sourceUrl ? active.sourceUrl + (isPdf
						? `#page=${data.pageNumber}`
						: `#:~:text=${encodeURIComponent(result.term).replace(/-/g, '%2D')}`) : '#';
					else sourceLink.removeAttribute('href');
					tag.querySelector('svg').style.display = canPreviewFile(active.record) ? '' : 'none';
					if (++count % 100 === 0) {
						updateResultsVisibility();
						if (addedSearchResults) followSearchResults();
						addedSearchResults = false;
						await new Promise(resolve => setTimeout(resolve, 0));
						if (data.id !== revision || !item.isConnected || pendingPages.has(key) || data.threshold !== Number(similarityInput.value)) break;
					}
				}
				updateResultsVisibility();
				if (addedSearchResults) followSearchResults();
				// Optional search UI memory: retain only keywords already rendered.
				if (data.id === revision && item.isConnected && data.threshold === Number(similarityInput.value)) {
					const visible = new Set(Array.from(tags.children, tag => tag.dataset.occurrence));
					window.searchUiMemory?.savePage(active.record, data.pageNumber,
						data.terms.filter(result => visible.has(result.id)));
				}
				await new Promise(resolve => setTimeout(resolve, 0));
			}
		} catch (error) {
			searchFailed = true;
			icon.title = error.message;
			console.error(`[PDFSearch] rendering-failed | message=${error.message}`);
		} finally { rendering = false; updateSearchStatus(); }
	}

	function stopWorker(keepUsage = false) {
		clearTimeout(thresholdTimer);
		revision++;
		searchController?.abort();
		searchController = null;
		document.dispatchEvent(new CustomEvent('pdf-search-progress', { detail: null }));
		worker?.terminate();
		worker = null;
		workerBusy = false;
		pendingPages.clear();
		warnOnEmpty = false;
		if (!keepUsage) {
			searchUsage = null;
		}
		updateSearchStatus();
	}

	async function submitSearch(warn = false) {
		if (input.value.trim().length === 1) return;
		if (warn && (!input.value.trim() || !activeDocuments.size)) return;
		// Changing only the similarity threshold reuses the same search and its pending usage check.
		stopWorker(!warn && input.value.trim() === submittedQuery && Boolean(submittedQuery));
		submittedQuery = input.value.trim();
		// Optional search UI memory: a new search replaces the previous snapshot.
		window.searchUiMemory?.begin(input.value, submittedQuery, Number(similarityInput.value));
		searchFailed = false;
		lastSearchKeyword = null;
		for (const active of activeDocuments.values()) { active.tree.replaceChildren(); active.pages.clear(); }
		updateResultsVisibility();
		container.classList.toggle('query-active', Boolean(submittedQuery && activeDocuments.size));
		if (!submittedQuery || !activeDocuments.size) { updateSearchStatus(); return; }
		if (warn && !document.querySelector('#settingsdiv.open')) {
			window.scrollTo({ top: 0, behavior: 'instant' });
		}
		warnOnEmpty = warn;
		searchUsage ??= { pending: null, allowed: false };
		const id = revision;
		searchController = new AbortController();
		const signal = searchController.signal;
		let currentWorker = null;
		let database;
		try {
			if (advanced) currentWorker = await window.pdfWorkers.create('advanced-search-worker.js');
			else database = await window.openSearchDatabase();
		} catch (error) {
			if (signal.aborted || id !== revision) return;
			searchFailed = true;
			icon.title = error.message;
			stopWorker();
			console.error(`[PDFSearch] search-start-failed | code=${error.code} | message=${error.message}`);
			return;
		}
		if (signal.aborted || id !== revision) { currentWorker?.terminate(); return; }
		worker = currentWorker;
		workerBusy = true;
		const receive = async data => {
			if (data.id !== revision || worker !== currentWorker) return;
			if (data.type === 'query-vectors') {
				try {
					const result = await window.contentEmbeddings.queryVectors(data.texts, data.language);
					if (id === revision && worker === currentWorker) currentWorker.postMessage({ type: 'query-vectors', requestId: data.requestId, result });
				} catch (error) {
					if (id === revision && worker === currentWorker) currentWorker.postMessage({ type: 'query-vectors', requestId: data.requestId, error: error.message });
				}
				return;
			}
			if (data.type === 'status') {
				workerBusy = data.busy;
				if (!data.busy) document.dispatchEvent(new CustomEvent('pdf-search-progress', { detail: null }));
			} else if (data.type === 'results') {
				if (data.threshold !== Number(similarityInput.value)) return;
				for (const [viewKey, active] of activeDocuments) {
					if (active.record.hash === data.hash) pendingPages.set(`${viewKey}:${data.pageNumber}`, { ...data, viewKey });
				}
				renderPages();
			} else if (data.type === 'reset-document') {
				if (window.searchUiMemory?.hasPendingFolder(data.hash)) return;
				// Optional search UI memory.
				window.searchUiMemory?.forget(data.hash);
				for (const active of activeDocuments.values()) {
					if (active.record.hash === data.hash) { active.tree.replaceChildren(); active.pages.clear(); }
				}
				for (const [key, page] of pendingPages) if (page.hash === data.hash) pendingPages.delete(key);
				updateResultsVisibility();
			} else if (data.type === 'error' || data.type === 'warning') {
				searchFailed = true;
				icon.title = data.message;
				console.error(`[PDFSearch] ${data.type} | message=${data.message}`);
			}
			updateSearchStatus();
		};
		if (!advanced) {
			const threshold = Number(similarityInput.value);
			startDocumentSearch(database, submittedQuery, threshold, signal, data => receive({ ...data, id, threshold }));
			updateSearchStatus();
			return;
		}
		currentWorker.onmessage = event => receive(event.data);
		currentWorker.onerror = event => {
			if (worker !== currentWorker) return;
			searchFailed = true;
			icon.title = event.message;
			stopWorker();
			updateSearchStatus();
			console.error(`[PDFSearch] worker-failed | message=${event.message}`);
		};
		const text = submittedQuery;
		let language = null;
		try {
			language = await window.contentEmbeddings.prepareQuery(text);
			if (id !== revision || worker !== currentWorker) return;
			console.log(`[PDFSearch] query-language | query=${JSON.stringify(text)} | detected=${language.detectedLanguage || 'und'} | language=${language.language} | confidence=${language.confidence.toFixed(3)} | usedDefault=${language.usedDefault === true} | embeddings=${language.supported}`);
			if (!language.supported) {
				document.dispatchEvent(new CustomEvent('pdf-language-warning', { detail: {
					message: language.language === 'und'
						? (greekUI ? 'Δεν αναγνωρίστηκε η γλώσσα αναζήτησης. Επιλέξτε μια υποστηριζόμενη γλώσσα στις ρυθμίσεις. Η αναζήτηση κειμένου παραμένει διαθέσιμη.' : 'Search language is unknown. Select a supported language in Settings. Text matching remains available.')
						: (greekUI ? `Η σημασιολογική αναζήτηση δεν υποστηρίζεται για τη γλώσσα ${language.name}. Η αναζήτηση κειμένου παραμένει διαθέσιμη.` : `${language.name} is not supported for semantic search. Text matching remains available.`)
				} }));
			}
		} catch (error) {
			if (id !== revision || worker !== currentWorker) return;
			searchFailed = true;
			icon.title = error.message;
			console.error(`[PDFSearch] language-detection-failed | message=${error.message}`);
		}
		currentWorker.postMessage({ id, text, language, threshold: Number(similarityInput.value) });
		updateSearchStatus();
	}

	function renderDocumentStatus(active) {
		const status = active.record.processingStatus || (active.record.failed ? 'failed' : active.record.done ? 'done' : 'waiting');
		const indicator = active.section.querySelector('.document-file-status');
		const labels = { waiting: (greekUI ? 'Σε αναμονή' : 'Waiting'), processing: (greekUI ? 'Σε εξέλιξη' : 'Processing'), cancelled: (greekUI ? 'Ακυρώθηκε' : 'Cancelled'), done: (greekUI ? 'Ολοκληρώθηκε' : 'Done'), failed: (greekUI ? 'Απέτυχε' : 'Failed') };
		indicator.textContent = { waiting: '📑', processing: '⏳', cancelled: '❎', done: '✔️', failed: '❌' }[status];
		indicator.title = labels[status];
		if (status === 'failed' && active.record.failureReason === 'user-skipped') {
			indicator.title = (greekUI ? 'Παραλείφθηκε από τον χρήστη. Επιλέξτε «Επανάληψη» για νέα προσπάθεια.' : 'Skipped by user. Select Retry to try again.');
		} else if (status === 'failed') {
			const version = active.record.indexingVersion;
			indicator.title = (version ? (greekUI ? `Η επεξεργασία απέτυχε στην έκδοση ${version}.` : `Processing failed in version ${version}.`) : (greekUI ? 'Η επεξεργασία απέτυχε.' : 'Processing failed.'))
				+ (greekUI ? ' Για νέα προσπάθεια, επιλέξτε «Επανάληψη».' : ' To try this file again, select Retry.');
			if (active.record.processingError) indicator.title += '\n' + active.record.processingError;
		}
		const warnings = active.record.aiWarnings || [];
		if (status === 'done' && warnings.length) {
			indicator.textContent = '⚠️';
			indicator.title = warnings.map(warning => `${warning.stage} | ${greekUI ? 'Σελίδα' : 'Page'} ${warning.pageNumber}${warning.imageNumber ? ` | ${greekUI ? 'Εικόνα' : 'Image'} ${warning.imageNumber}` : ''}: ${warning.message}`).join('\n');
		}
		indicator.setAttribute('aria-label', status === 'done' && warnings.length ? (greekUI ? 'Ολοκληρώθηκε με προειδοποιήσεις' : 'Completed with warnings') : labels[status]);
		active.section.classList.toggle('processing-done', status === 'done');
	}

	async function readDocumentList() {
		const readRevision = ++documentReadRevision;
		let database;
		try {
			await window.folderAccessRecoveryPromise;
			await window.pdfProjectAccess.load();
			if (readRevision !== documentReadRevision) return;
			database = await new Promise((resolve, reject) => {
				const request = indexedDB.open('ceres-pdf-search', searchText.databaseVersion);
				request.onupgradeneeded = () => request.transaction.abort();
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(request.error);
			});
			const stored = await new Promise((resolve, reject) => {
				const transaction = database.transaction(['documentText', 'processingState']);
				const documents = transaction.objectStore('documentText').getAll();
				const selection = transaction.objectStore('processingState').get('active-selection');
				transaction.oncomplete = () => {
					const selected = new Set(selection.result || []);
					resolve({ records: documents.result.sort((a, b) => a.selectionIndex - b.selectionIndex), selected });
				};
				transaction.onabort = () => reject(transaction.error);
			});
			if (readRevision !== documentReadRevision) return;
			const records = window.searchUiMemory.displayRecords(
				stored.records.filter(record => !record.source || ['user', 'project'].includes(record.source)), stored.selected);
			const selected = new Set(records.map(record => record.viewKey));
			for (const [viewKey, active] of activeDocuments) {
				if (selected.has(viewKey)) continue;
				if (active.sourceUrl) URL.revokeObjectURL(active.sourceUrl);
				active.section.remove();
				activeDocuments.delete(viewKey);
				for (const [key, page] of pendingPages) if (page.viewKey === viewKey) pendingPages.delete(key);
			}
			// Optional search UI memory: discard results for removed or reindexed files.
			window.searchUiMemory?.retain(records);
			if (!records.length && !window.accessDirectories.length) {
				showEmptyState();
				return;
			}
			for (const record of records) renderDocument(record);
			const orderedNodes = [];
			container.querySelectorAll('.document-source-heading, .pdf-search-empty-state').forEach(node => node.remove());
			const userDocuments = Array.from(activeDocuments.values()).filter(active => (active.record.source || 'user') === 'user');
			if (userDocuments.length) {
				const heading = document.createElement('h3');
				heading.className = 'document-source-heading';
				heading.textContent = (greekUI ? '📎 Συνημμένα αρχεία' : '📎 User Files');
				const clean = document.createElement('button');
				clean.type = 'button';
				clean.className = 'folder-access-revoke user-files-clean';
				clean.textContent = (greekUI ? 'Εκκαθάριση' : 'Clean');
				clean.addEventListener('click', () => window.runPdfCommand('clear-active'));
				heading.append(clean);
				orderedNodes.push(heading);
				for (const active of userDocuments) orderedNodes.push(active.section);
			}
			const sourceGroups = new Map();
			for (const directory of window.accessDirectories) {
				const key = directory.source || directory.id;
				if (!sourceGroups.has(key)) sourceGroups.set(key, []);
				sourceGroups.get(key).push(directory);
			}
			for (const group of Array.from(sourceGroups.values()).reverse()) {
				const directory = group[0];
				const heading = document.createElement('h3');
				heading.className = 'document-source-heading';
				heading.dataset.folderId = directory.id;
				const name = document.createElement('span');
				name.textContent = '📁 ' + (directory.source || directory.handle.name.charAt(0).toLocaleUpperCase() + directory.handle.name.slice(1));
				const revoke = document.createElement('button');
				revoke.type = 'button';
				revoke.className = 'folder-access-revoke';
				revoke.textContent = (greekUI ? 'Ανάκληση πρόσβασης' : 'Revoke');
				revoke.addEventListener('click', () => removeFolderAccess(directory.id));
				heading.append(name, revoke);
				if (window.desktopPlatform) {
					for (const item of group.filter(item => !item.granted)) {
						const reconnect = document.createElement('button');
						reconnect.type = 'button';
						reconnect.className = 'folder-access-revoke';
						reconnect.textContent = (greekUI ? 'Επανασύνδεση' : 'Reconnect');
						reconnect.title = item.handle._path;
						reconnect.addEventListener('click', async () => {
							reconnect.disabled = true;
							try {
								if (await item.handle.queryPermission() !== 'granted') await item.handle.requestPermission();
								await activateDirectoryHandle(item.handle, item.source);
							} catch (error) {
								if (error.name !== 'AbortError') trigger_error(`${error.name}: ${error.message}`);
							} finally {
								reconnect.disabled = false;
							}
						});
						heading.append(reconnect);
					}
				}
				orderedNodes.push(heading);
				for (const active of activeDocuments.values()) {
					if (active.record.source !== 'project' || !group.some(item => item.id === active.record.folderId)) continue;
					orderedNodes.push(active.section);
				}
			}
			let next = container.firstElementChild;
			for (const node of orderedNodes) {
				if (node === next) next = next.nextElementSibling;
				else container.insertBefore(node, next);
			}
			updateResultsVisibility();
		} catch (error) {
			if (readRevision === documentReadRevision) console.error(`[PDFSearch] document-list-failed | message=${error.message}`);
		} finally {
			database?.close();
		}
	}

	for (const name of ['pdf-document-opened', 'pdf-document-processing', 'pdf-indexing-reset', 'pdf-selection-updated', 'pdf-sources-changed']) {
		document.addEventListener(name, readDocumentList);
	}

	function renderDocument(record) {
		let active = activeDocuments.get(record.viewKey);
		if (active) {
			if (active.record.contentRevision !== record.contentRevision) {
				active.tree.replaceChildren();
				active.pages.clear();
				for (const [key, page] of pendingPages) if (page.viewKey === record.viewKey) pendingPages.delete(key);
				updateResultsVisibility();
			}
			active.record = record;
		} else {
			active = { record, sourceUrl: undefined,
				pages: new Map(), section: document.createElement('section'), tree: document.createElement('ul') };
			active.section.className = 'pdf-document-results';
			active.section.dataset.documentHash = record.hash;
			active.section.dataset.source = record.source || 'user';
			active.tree.className = 'document-keyword-tree';
			active.tree.hidden = true;
			const heading = document.createElement('div');
			heading.className = 'document-file-heading';
			const status = document.createElement('span');
			status.className = 'document-file-status';
			status.setAttribute('role', 'img');
			const link = document.createElement('a');
			link.className = 'active-document-name';
			link.target = '_blank';
			link.rel = 'noopener';
			link.addEventListener('click', event => { event.preventDefault(); openPdfSource(active); });
			const locate = document.createElement('button');
			locate.type = 'button';
			locate.className = 'document-file-locate';
			locate.textContent = '📂';
			locate.title = (greekUI ? 'Άνοιγμα στην Εξερεύνηση αρχείων' : 'Open in File Explorer');
			locate.setAttribute('aria-label', (greekUI ? 'Άνοιγμα στην Εξερεύνηση αρχείων' : 'Open in File Explorer'));
			active.locate = locate;
			locate.addEventListener('click', () => {
				const { hash, folderId, source, previewOnly } = active.record;
				if (previewOnly) return;
				const getFile = source === 'project' ? () => window.pdfProjectAccess.desktopFile(hash, folderId) : null;
				window.pdfSourceCache.revealFile(hash, getFile);
			});
			heading.append(status, link);
			const actions = document.createElement('div');
			actions.className = 'document-file-actions';
			heading.append(actions);
			const retry = document.createElement('button');
			retry.type = 'button';
			retry.className = 'folder-access-revoke';
			retry.textContent = (greekUI ? 'Επανάληψη' : 'Retry');
			retry.setAttribute('aria-label', (greekUI ? `Επανάληψη επεξεργασίας του αρχείου ${record.filename}` : `Retry ${record.filename}`));
			retry.addEventListener('click', async () => {
				retry.disabled = true;
				try {
					await window.runPdfCommand('retry-file', { documentHash: active.record.hash });
				} finally {
					retry.disabled = false;
				}
			});
			active.retry = retry;
			const skip = document.createElement('button');
			skip.type = 'button';
			skip.className = retry.className;
			skip.textContent = (greekUI ? 'Παράλειψη' : 'Skip');
			skip.setAttribute('aria-label', (greekUI ? `Παράλειψη αρχείου ${record.filename}` : `Skip ${record.filename}`));
			skip.addEventListener('click', () => {
				skip.disabled = true;
				window.runPdfCommand('skip-file', { documentHash: active.record.hash, attempt: active.skipAttempt });
			});
			active.skip = skip;
			actions.append(skip, retry, locate);
			active.section.append(heading);
			active.section.append(active.tree);
			activeDocuments.set(record.viewKey, active);
			container.append(active.section);
		}
		for (const page of window.searchUiMemory.pages(record)) {
			const key = `${record.viewKey}:${page.pageNumber}`;
			if (active.pages.has(page.pageNumber) || pendingPages.has(key)) continue;
			pendingPages.set(key, { ...page, hash: record.hash, viewKey: record.viewKey,
				id: revision, threshold: Number(similarityInput.value) });
		}
		renderPages();
		active.section.dataset.source = record.source || 'user';
		renderDocumentStatus(active);
		active.skipAttempt = record.processingStatus === 'processing' && !record.previewOnly && window.pdfSkipAttempt(record.hash);
		active.skip.hidden = !active.skipAttempt;
		active.skip.disabled = !active.skipAttempt;
		active.retry.hidden = !record.failed || Boolean(record.previewOnly);
		active.locate.disabled = !window.hostStdio || Boolean(record.previewOnly) ||
			(record.source !== 'project' && !localStorage.getItem('whirlpool-file-path:' + record.hash));
		active.locate.classList.toggle('folder-disconnected', active.locate.disabled);
		const link = active.section.querySelector('.active-document-name');
		link.textContent = active.record.relativePath || active.record.filename;
		link.title = link.textContent;
		if (!active.record.previewOnly && (['mammoth', 'jsdoc', 'webodf', 'pdfjs', 'sheetjs', 'image', 'web-ppt', 'odp'].includes(active.record.parser) || active.record.type === 'application/pdf' || active.record.type?.startsWith('image/'))) {
			link.href = documentViewerUrl(active.record);
		} else if (canPreviewFile(active.record)) link.href = active.sourceUrl || '#';
		else link.removeAttribute('href');
		for (const [pageNumber, item] of active.pages) {
			item.firstElementChild.hidden = pageNumber !== 0 && !active.record.sheetNames && !active.record.wordPaginationVersion && !active.record.presentationVersion &&
				active.record.type !== 'application/pdf' && active.record.parser !== 'pdfjs';
		}
		container.classList.add('has-document');
		container.querySelector('.pdf-search-empty-state')?.remove();
		container.classList.toggle('query-active', Boolean(submittedQuery));
	}

	input.addEventListener('keydown', event => {
		if (event.key !== 'Enter' || event.isComposing) return;
		event.preventDefault();
		scrollToSearchResult = true;
		submitSearch(true);
	});
	icon.addEventListener('click', () => { scrollToSearchResult = true; submitSearch(true); });
	input.addEventListener('input', () => {
		// Optional search UI memory.
		window.searchUiMemory?.updateInput(input.value);
		if (!input.value.trim()) { stopSearchScroll(); submitSearch(); }
	});
	similarityInput.addEventListener('input', () => {
		if (!advanced && searchController) {
			clearTimeout(thresholdTimer);
			thresholdTimer = setTimeout(() => submitSearch(), 150);
		}
		// Optional search UI memory: restored results have no worker to refilter them.
		if (window.searchUiMemory && window.searchUiMemory.read().threshold !== Number(similarityInput.value)) {
			window.searchUiMemory?.setThreshold(Number(similarityInput.value));
			if (!worker) {
				pendingPages.clear();
				for (const active of activeDocuments.values()) { active.tree.replaceChildren(); active.pages.clear(); }
				updateResultsVisibility();
			}
		}
		worker?.postMessage({ type: 'threshold', threshold: Number(similarityInput.value) });
	});
	function showEmptyState() {
		documentReadRevision++;
		stopWorker();
		stopSearchScroll();
		// Optional search UI memory.
		window.searchUiMemory?.clearResults();
		for (const active of activeDocuments.values()) if (active.sourceUrl) URL.revokeObjectURL(active.sourceUrl);
		activeDocuments.clear();
		container.replaceChildren();
		container.classList.remove('has-document', 'query-active', 'has-search-results');
		const button = document.createElement('button');
		button.type = 'button';
		button.className = 'pdf-search-empty-state pdf-open-file-trigger';
		button.innerHTML = '<img src="../favicon-3.png" alt=""><span></span>';
		button.querySelector('span').textContent = container.dataset.emptyMessage;
		container.append(button);
		updateSearchStatus();
	}
	document.addEventListener('pdf-document-empty', readDocumentList);
	document.addEventListener('project-access-state-changed', readDocumentList);
	document.addEventListener('active-document-cleared', () => {
		window.searchUiMemory?.clearFolder();
		showEmptyState();
	});
	document.addEventListener('pdf-database-delete-start', () => {
		window.searchUiMemory?.clearFolder();
		documentReadRevision++;
		stopWorker();
		stopSearchScroll();
		pendingPages.clear();
		window.searchUiMemory?.clearResults();
		for (const active of activeDocuments.values()) {
			active.tree.replaceChildren();
			active.pages.clear();
		}
		updateResultsVisibility();
	});
	document.addEventListener('pdf-document-warning', ({ detail }) => {
		const message = document.createElement('div');
		message.textContent = detail.filename;
		for (const warning of detail.warnings) {
			const line = document.createElement('div');
			line.textContent = `${warning.stage} | ${greekUI ? 'Σελίδα' : 'Page'} ${warning.pageNumber}${warning.imageNumber ? ` | ${greekUI ? 'Εικόνα' : 'Image'} ${warning.imageNumber}` : ''}: ${warning.message}`;
			message.append(line);
		}
		trigger_warning(message.innerHTML);
	});
	for (const name of ['pdf-parser-error', 'pdf-ocr-error', 'pdf-document-error', 'pdf-language-warning']) document.addEventListener(name, ({ detail }) => {
		const message = `[PDFSearch] event=${name} | documentHash=${detail.documentHash || ''} | message=${detail.message}`;
		if (name === 'pdf-language-warning') console.warn(message);
		else console.error(message);
	});
	window.addEventListener('load', () => window.runPdfCommand('restore-document'));
	window.addEventListener('pagehide', () => {
		documentReadRevision++;
		stopWorker();
		stopSearchScroll();
		for (const active of activeDocuments.values()) if (active.sourceUrl) URL.revokeObjectURL(active.sourceUrl);
	});
})();
