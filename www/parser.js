(() => {
	const DATABASE_NAME = 'ceres-pdf-search';
	const DATABASE_VERSION = searchText.databaseVersion;
	const TEXT_VERSION = 6;
	const indexingVersion = window.APP_EXTENSION_VERSION || window.chrome?.runtime?.getManifest?.().version
		|| 'web-' + (new URL(document.currentScript.src).searchParams.get('v') || TEXT_VERSION);
	let databasePromise = null;
	let commandQueue = Promise.resolve();
	let processingTask = Promise.resolve();
	let processingActive = false;
	let processingController = null;
	let processingDocumentHash = null;
	let skippableAttempt = null;
	const userSkip = new DOMException('Skipped by user.', 'AbortError');
	window.pdfSkipAttempt = hash => processingDocumentHash === hash ? skippableAttempt : null;
	let batchActive = false;
	let batchId = '';
	let preparing = 0;
	const parsingQueue = [];
	let generation = 0;
	const sourceUrls = new Map();
	let activeSelection = [];
	let stateReady = null;
	let stateWrites = Promise.resolve();

	function needsVersionReindex(record) {
		// Για αυτόματη επανευρετηρίαση μετά από αλλαγή έκδοσης, αφαίρεσε το // από την επόμενη γραμμή.
		// if (record?.indexingVersion !== indexingVersion) return true;
		return false;
	}

	function processingStateChanged() {
		window.pdfProcessingState = { preparing: preparing > 0, busy: processingActive || parsingQueue.length > 0 };
		if (stateReady) saveProcessingState().catch(error => emit('pdf-parser-error', { message: error.message }));
		emit('pdf-processing-state', window.pdfProcessingState);
	}

	function loadProcessingState() {
		if (!stateReady) stateReady = openDatabase().then(database => new Promise((resolve, reject) => {
			const transaction = database.transaction('processingState');
			const request = transaction.objectStore('processingState').get('current');
			transaction.oncomplete = () => {
				if (!batchId) batchId = request.result?.batchId || '';
				processingStateChanged();
				resolve();
			};
			transaction.onabort = () => reject(transaction.error);
		}));
		return stateReady;
	}

	function saveProcessingState() {
		const state = { batchId,
			preparing: preparing > 0, busy: processingActive || parsingQueue.length > 0 };
		stateWrites = stateWrites.then(async () => {
			const database = await openDatabase();
			await new Promise((resolve, reject) => {
				const transaction = database.transaction('processingState', 'readwrite');
				transaction.objectStore('processingState').put(state, 'current');
				transaction.oncomplete = resolve;
				transaction.onabort = () => reject(transaction.error);
			});
		});
		return stateWrites;
	}

	function loadPdfJs() {
		return window.pdfWorkers.loadPdf();
	}

	function emit(name, detail = {}) {
		console.log(`[PDFParser] event-dispatch | event=${name} | hash=${detail.record?.hash || detail.image?.documentHash || 'none'} | characters=${detail.text?.length || 0} | imageBytes=${detail.image?.bytes?.byteLength || 0}`);
		document.dispatchEvent(new CustomEvent(name, { detail }));
	}

	function assertCurrent(selection) {
		if (selection !== generation) throw new DOMException('PDF processing cancelled', 'AbortError');
	}

	function openDatabase() {
		if (databasePromise) return databasePromise;
		databasePromise = new Promise((resolve, reject) => {
			const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
			// Add OCR geometry without replacing existing text or image records.
			request.onupgradeneeded = (event) => {
				const database = request.result;
				if (!database.objectStoreNames.contains('ocrLayout')) database.createObjectStore('ocrLayout', { keyPath: ['imageHash', 'languages', 'version'] });
				if (!database.objectStoreNames.contains('processingState')) database.createObjectStore('processingState');
				if (!database.objectStoreNames.contains('documentText')) {
					const documents = database.createObjectStore('documentText', { keyPath: 'hash' });
					documents.createIndex('filename', 'filename');
				}
				if (!database.objectStoreNames.contains('images')) {
					const images = database.createObjectStore('images', { keyPath: ['documentHash', 'imageNumber'] });
					images.createIndex('documentHash', 'documentHash');
				}
				for (const name of ['pageText', 'ocrText']) {
					if (database.objectStoreNames.contains(name)) continue;
					const keyPath = ['documentHash', name === 'pageText' ? 'pageNumber' : 'imageNumber'];
					const store = database.createObjectStore(name, { keyPath });
					store.createIndex('documentHash', 'documentHash');
					if (name === 'ocrText') store.createIndex('imageHash', 'imageHash');
				}
				if (!database.objectStoreNames.contains('termVectors')) {
					database.createObjectStore('termVectors', { keyPath: ['identity', 'term'] });
				}
				for (const name of ['documentTerms', 'embeddingState']) {
					if (database.objectStoreNames.contains(name)) continue;
					const keyPath = ['documentHash', 'source', 'segment'];
					if (name === 'documentTerms') keyPath.push('term');
					const store = database.createObjectStore(name, { keyPath });
					store.createIndex('documentHash', 'documentHash');
					store.createIndex('source', 'source');
				}
				console.log(`[PDFParser] database-upgrade | database=${DATABASE_NAME} | from=${event.oldVersion} | to=${DATABASE_VERSION}`);
			};
			request.onsuccess = () => {
				const database = request.result;
				database.onversionchange = (event) => {
					generation++;
					parsingQueue.length = 0;
					batchActive = false;
					database.close();
					databasePromise = null;
					if (event.newVersion === null) {
						emit('active-document-cleared');
					}
					emit('pdf-parser-error', { message: 'The document cache changed in another window. Reload this window.' });
				};
				console.log(`[PDFParser] database-opened | database=${DATABASE_NAME} | version=${DATABASE_VERSION} | activeStores=documentText,pageText,images,ocrText,processingState`);
				resolve(database);
			};
			request.onerror = () => { databasePromise = null; reject(request.error); };
			request.onblocked = () => emit('pdf-parser-progress', { status: (greekUI ? 'Κλείστε τα παλαιότερα παράθυρα της εφαρμογής για να ενημερωθεί η προσωρινή μνήμη εγγράφων.' : 'Close older app windows to update the document cache.') });
		});
		return databasePromise;
	}

	async function readDocument(hash, completedPages) {
		const database = await openDatabase();
		return new Promise((resolve, reject) => {
			const transaction = database.transaction(['documentText', 'pageText', 'ocrText']);
			const request = transaction.objectStore('documentText').get(hash);
			const pages = transaction.objectStore('pageText').index('documentHash').getAll(hash);
			const recognition = transaction.objectStore('ocrText').index('documentHash').getAll(hash);
			transaction.oncomplete = () => {
				const record = request.result;
				if (!record) { resolve(undefined); return; }
				if (record.textVersion && record.textVersion !== TEXT_VERSION) { resolve(record); return; }
				const ocr = new Map(recognition.result.filter(row => row.contentRevision === record.contentRevision && row.status === 'complete').map(row => [row.imageNumber, row]));
				const currentPages = pages.result.filter(page => page.contentRevision === record.contentRevision);
				if (completedPages) {
					for (const page of currentPages) {
						if (page.pipelineComplete) completedPages.add(page.pageNumber);
					}
				}
				const text = currentPages
					.sort((a, b) => a.pageNumber - b.pageNumber)
					.map(page => page.text.replace(/(\[Image START \| Number: (\d+) \| SHA-256: ([a-f0-9]+)\])\s*(\[Image END \| Number: \2 \| SHA-256: \3\])/g,
						(_, start, number, hash, end) => {
							const row = ocr.get(Number(number));
							return `${start}\n${row?.imageHash === hash ? row.text : ''}\n${end}`;
						})).join('\n\n');
				resolve({ ...record, text });
			};
			transaction.onabort = () => reject(transaction.error);
		});
	}

	async function saveDocument(record, images, selection, newRevision = false, appendedText = null) {
		const database = await openDatabase();
		assertCurrent(selection);
		let characterCount = 0;
		await new Promise((resolve, reject) => {
			const transaction = database.transaction(['documentText', 'images', 'pageText'], 'readwrite');
			const documents = transaction.objectStore('documentText');
			const imageStore = transaction.objectStore('images');
				// Page text and recognition are stored independently from document metadata.
			const currentRequest = documents.get(record.hash);
			currentRequest.onsuccess = () => {
				const current = currentRequest.result;
				if (!newRevision && current?.contentRevision !== record.contentRevision) {
					reject(new Error('The document changed while its text was being saved.'));
					transaction.abort();
					return;
				}
				const { text, ...metadata } = record;
				const entry = activeSelection.find(entry => entry.hash === record.hash);
				const saved = { ...(newRevision ? {} : current), ...metadata, source: entry?.source || current?.source || 'user',
					contentHash: entry?.contentHash || record.hash, sources: entry?.sources || current?.sources || [metadata.source || 'user'] };
				saved.processingStatus = current?.processingStatus || 'waiting';
				saved.indexingVersion = newRevision ? indexingVersion : current?.indexingVersion;
				saved.done = current?.done === true;
				saved.failed = current?.failed === true;
				saved.processingError = current?.processingError || '';
				saved.aiWarnings = current?.contentRevision === record.contentRevision ? current.aiWarnings || [] : [];
				saved.progressBatch = current?.progressBatch || batchId;
				saved.searchRevision = (current?.searchRevision || 0) + 1;
				saved.selectionIndex = activeSelection.findIndex(entry => entry.hash === record.hash);
				delete saved.text;
				if (appendedText !== null) {
					transaction.objectStore('pageText').put({ documentHash: record.hash, pageNumber: record.processedPages, contentRevision: record.contentRevision, text: appendedText, imageCount: images.length });
					characterCount = appendedText.length;
				}
				documents.put(saved);
			};
			for (const image of images) imageStore.put({ ...image, documentHash: record.hash, contentRevision: record.contentRevision });
			transaction.oncomplete = resolve;
			transaction.onabort = () => reject(transaction.error);
		});
		assertCurrent(selection);
		console.log(`[PDFParser] cache-write-committed | hash=${record.hash} | revision=${record.contentRevision} | characters=${characterCount} | imagesWritten=${images.length} | imageCount=${record.imageCount} | pages=${record.processedPages}/${record.pageCount} | complete=${record.complete}`);
	}

	async function sendStoredDocument(hash, selection) {
		const stored = await readDocument(hash);
		assertCurrent(selection);
		if (!stored || typeof stored.text !== 'string') {
			throw new Error('Document text was not found. Open the original file again.');
		}
		if (stored.textVersion !== TEXT_VERSION) {
			throw new Error(`Open ${stored.filename} again to update its text and image markers.`);
		}
		const { text, ...record } = stored;
		const viewId = crypto.randomUUID();
		emit('pdf-document-opened', { record, viewId, sourceUrl: sourceUrls.get(hash), fromCache: true });
		emit('pdf-document-restored', { record, viewId });
		return record;
	}

	async function restoreActiveDocument(selection) {
		await window.folderAccessRecoveryPromise;
		await window.pdfProjectAccess.refresh();
		const entries = [...await window.pdfSourceCache.load(), ...await window.pdfProjectAccess.load()];
		assertCurrent(selection);
		const seen = new Set(entries.map(entry => entry.hash));
		const unavailable = new Map();
		const previousSelection = await readActiveSelection();
		assertCurrent(selection);
		const candidates = new Map();
		for (const hash of previousSelection) if (!seen.has(hash)) candidates.set(hash, 'selection');
		for (const record of window.searchUiMemory?.disconnectedFolderRecords?.() || []) {
			if (record?.hash && !seen.has(record.hash) && !candidates.has(record.hash)) candidates.set(record.hash, 'snapshot');
		}
		if (candidates.size) {
			const stored = await readStoredRecords([...candidates.keys()]);
			assertCurrent(selection);
			for (const [hash, origin] of candidates) {
				const record = stored.get(hash);
				if (!record) continue;
				const source = (record.source || 'user') === 'user' ? 'user' : 'project';
				let failure;
				let file;
				try {
					if (source === 'user') {
						file = await window.pdfSourceCache.readFile(hash);
						file.documentHash = hash;
						file.source = 'user';
						file.relativePath = record.relativePath || record.filename;
					} else {
						await window.pdfProjectAccess.read(hash);
					}
				} catch (error) {
					failure = error;
				}
				if (file) {
					entries.push({ hash, file });
					seen.add(hash);
					continue;
				}
				if (!failure) {
					entries.push({ hash, contentHash: record.contentHash || hash, filename: record.filename,
						relativePath: record.relativePath || record.filename, type: record.type, source: 'project' });
					seen.add(hash);
					continue;
				}
				const message = `${failure.name}: ${failure.message}${failure.code !== undefined ? ` (code: ${failure.code})` : ''}`;
				console.error(`[PDFParser] source-unavailable | hash=${hash} | file=${JSON.stringify(record.filename || record.relativePath)} | origin=${origin} | message=${message}`);
				unavailable.set(hash, message);
				entries.push({ hash, contentHash: record.contentHash || hash, filename: record.filename,
					relativePath: record.relativePath || record.filename, type: record.type, source });
				seen.add(hash);
			}
		}
		const records = await registerSelection(entries, selection, true, unavailable);
		const selected = new Set(entries.map(entry => entry.hash));
		for (let index = parsingQueue.length - 1; index >= 0; index--) {
			const source = parsingQueue[index].file;
			if (!selected.has(source.documentHash || source.hash)) parsingQueue.splice(index, 1);
		}
		if (processingDocumentHash && !selected.has(processingDocumentHash)) {
			processingController?.abort(new DOMException('Document source disconnected', 'AbortError'));
		}
		if (!entries.length) { emit('pdf-document-empty'); return; }
		const pending = new Set(records.filter(record => !record.done && !record.failed).map(record => record.hash));
		const files = entries.filter(entry => pending.has(entry.hash)).map(entry => entry.file || entry);
		if (files.length) processFiles(files, selection);
		processingStateChanged();
	}

	async function readActiveSelection() {
		const database = await openDatabase();
		return new Promise((resolve, reject) => {
			const transaction = database.transaction('processingState');
			const request = transaction.objectStore('processingState').get('active-selection');
			transaction.oncomplete = () => resolve(Array.isArray(request.result) ? request.result : []);
			transaction.onabort = () => reject(transaction.error);
		});
	}

	async function readStoredRecords(hashes) {
		const database = await openDatabase();
		return new Promise((resolve, reject) => {
			const transaction = database.transaction('documentText');
			const store = transaction.objectStore('documentText');
			const records = new Map();
			for (const hash of hashes) {
				const request = store.get(hash);
				request.onsuccess = () => { if (request.result) records.set(hash, request.result); };
			}
			transaction.oncomplete = () => resolve(records);
			transaction.onabort = () => reject(transaction.error);
		});
	}

	async function registerSelection(entries, selection, replace = false, unavailable = new Map()) {
		const database = await openDatabase();
		assertCurrent(selection);
		if (replace) activeSelection = [];
		for (const entry of entries) {
			const { hash, file } = entry;
			if (file) { file.documentHash = hash; file.source = 'user'; }
			const existing = activeSelection.find(entry => entry.hash === hash);
			const source = file ? 'user' : entry.source;
			if (existing) {
				if (!existing.sources.includes(source)) existing.sources.push(source);
				if (file && existing.source !== 'user') Object.assign(existing, {
					filename: file.name, relativePath: file.relativePath || file.name, type: file.type, source: 'user' });
			} else {
				activeSelection.push(file
					? { hash, contentHash: hash, filename: file.name, relativePath: file.relativePath || file.name, type: file.type, source: 'user', sources: ['user'] }
					: { hash, filename: entry.filename, relativePath: entry.relativePath, type: entry.type, source: 'project', sources: ['project'], contentHash: entry.contentHash });
			}
			if (file && !sourceUrls.has(hash)) sourceUrls.set(hash, URL.createObjectURL(file));
		}
		for (const [hash, url] of sourceUrls) {
			if (!activeSelection.some(entry => entry.hash === hash)) { URL.revokeObjectURL(url); sourceUrls.delete(hash); }
		}
		const records = await new Promise((resolve, reject) => {
			const transaction = database.transaction(['processingState', 'documentText'], 'readwrite');
			transaction.objectStore('processingState').put(activeSelection.map(entry => entry.hash), 'active-selection');
			const records = [];
			activeSelection.forEach((entry, selectionIndex) => {
				const request = transaction.objectStore('documentText').get(entry.hash);
				request.onsuccess = () => {
					const record = { ...request.result, ...entry, selectionIndex };
					if (indexingVersion === 'test' && /^test-\d{8}-\d+$/.test(record.indexingVersion)) {
						record.indexingVersion = 'test';
					}
					if ((record.done || record.failed) && needsVersionReindex(record)) {
						record.done = false;
						record.failed = false;
						delete record.failureReason;
						record.processingStatus = 'waiting';
						record.processingError = '';
					}
					const sourceError = unavailable.get(entry.hash);
					if (!sourceError && record.failed && record.failureReason === 'source-unavailable') {
						record.failed = false;
						record.processingStatus = 'waiting';
						record.processingError = '';
						delete record.failureReason;
					}
					if (sourceError && !record.done && !record.failed) {
						record.failed = true;
						record.processingStatus = 'failed';
						record.processingError = sourceError;
						record.failureReason = 'source-unavailable';
						record.indexingVersion = indexingVersion;
					}
					if (!record.done && !record.failed) {
						if (replace && !batchActive) {
							batchActive = true;
							if (!batchId) batchId = crypto.randomUUID();
						}
						record.progressBatch = batchId;
					}
					records[selectionIndex] = record;
					transaction.objectStore('documentText').put(record);
				};
			});
			transaction.oncomplete = () => resolve(records);
			transaction.onabort = () => reject(transaction.error);
		});
		assertCurrent(selection);
		for (const record of records) {
			emit('pdf-document-opened', { record, sourceUrl: sourceUrls.get(record.hash) });
		}
		emit('pdf-selection-updated');
		return records;
	}

	function processFiles(files, selection, force = false) {
		assertCurrent(selection);
		for (const file of files) {
			const hash = file.documentHash || file.hash;
			if (hash === processingDocumentHash || parsingQueue.some(entry => (entry.file.documentHash || entry.file.hash) === hash)) continue;
			parsingQueue.push({ file, force });
		}
		console.log(`[PDFParser] files-queued | added=${files.length} | pending=${parsingQueue.length} | preparing=${preparing}`);
		processPendingFiles();
	}

	async function setDocumentProcessingStatus(hash, status, selection, message = '', failureReason = '') {
		const database = await openDatabase();
		assertCurrent(selection);
		let record;
		await new Promise((resolve, reject) => {
			const transaction = database.transaction('documentText', 'readwrite');
			const store = transaction.objectStore('documentText');
			const request = store.get(hash);
			request.onsuccess = () => {
				record = request.result;
				if (request.result) store.put({ ...request.result, processingStatus: status, done: status === 'done',
					failed: status === 'failed', processingError: message, failureReason,
					indexingVersion: status === 'done' || status === 'failed' ? indexingVersion : record.indexingVersion });
			};
			transaction.oncomplete = resolve;
			transaction.onabort = () => reject(transaction.error);
		});
		assertCurrent(selection);
		emit('pdf-document-processing', { documentHash: hash });
		if (status === 'done' && record?.aiWarnings?.length) {
			emit('pdf-document-warning', { documentHash: hash, filename: record.filename, warnings: record.aiWarnings });
		}
	}

	function processPendingFiles() {
		if (processingActive) { processingStateChanged(); return; }
		if (!parsingQueue.length) {
			if (!preparing && batchActive) {
				batchActive = false;
				emit('pdf-batch-complete');
			}
			processingStateChanged();
			return;
		}
		processingActive = true;
		processingStateChanged();
		const selection = generation;
		processingTask = (async () => {
			assertCurrent(selection);
			await saveProcessingState();
			console.log('[PDFParser] processing-started | ocr=true');
			while (parsingQueue.length) {
				assertCurrent(selection);
				const { file: source, force } = parsingQueue.shift();
				processingDocumentHash = source.documentHash || source.hash;
				console.log(`[PDFParser] file-processing | filename=${JSON.stringify(source.name || source.filename)} | remaining=${parsingQueue.length} | order=parsing,ocr${window.contentEmbeddings ? ',embeddings' : ''}`);
				try {
					processingController = new AbortController();
					try {
						const stored = await readDocument(processingDocumentHash);
						assertCurrent(selection);
						const reindex = force || needsVersionReindex(stored);
						if (!reindex && (stored?.done || stored?.failed)) continue;
						skippableAttempt = processingController.signal;
						await setDocumentProcessingStatus(processingDocumentHash, 'processing', selection);
						assertCurrent(selection);
						processingController.signal.throwIfAborted();
						const record = await openFile(source, selection, reindex, processingController.signal);
						assertCurrent(selection);
						processingController.signal.throwIfAborted();
						skippableAttempt = null;
						await setDocumentProcessingStatus(record.hash, 'done', selection);
					} catch (error) {
						skippableAttempt = null;
						assertCurrent(selection);
						if (processingController.signal.reason === userSkip) {
							await setDocumentProcessingStatus(processingDocumentHash, 'failed', selection, userSkip.message, 'user-skipped');
							continue;
						}
						if (error.name === 'AbortError') {
							await setDocumentProcessingStatus(processingDocumentHash, 'cancelled', selection);
							return;
						}
						const message = `${error.name}: ${error.message}`;
						trigger_warning((greekUI ? `Απέτυχε η επεξεργασία του αρχείου ${source.name || source.filename}. ${message}` : `Could not process ${source.name || source.filename}. ${message}`), true);
						console.warn(`[PDFParser] file-processing-failed | filename=${JSON.stringify(source.name || source.filename)} | message=${message}`);
						await setDocumentProcessingStatus(processingDocumentHash, 'failed', selection, message);
						emit('pdf-parser-error', { message: `${source.name || source.filename}: ${message}` });
					}
				} finally {
					skippableAttempt = null;
					processingController = null;
					processingDocumentHash = null;
				}
			}
			assertCurrent(selection);
			if (!preparing && batchActive) {
				batchActive = false;
				emit('pdf-batch-complete');
			}
		})().catch(error => {
			if (selection === generation && error.name !== 'AbortError') {
				parsingQueue.length = 0;
				batchActive = false;
				emit('pdf-parser-error', { message: error.message });
			}
		}).finally(() => {
			processingActive = false;
			processingStateChanged();
			if (parsingQueue.length || (!preparing && batchActive)) processPendingFiles();
		});
	}

	async function processPage(record, pageNumber, selection, signal) {
		const checkCurrent = () => {
			assertCurrent(selection);
			signal.throwIfAborted();
		};
		checkCurrent();
		const database = await openDatabase();
		const warnings = await new Promise((resolve, reject) => {
			const transaction = database.transaction('images');
			const request = transaction.objectStore('images').index('documentHash').openCursor(record.hash);
			const entries = [];
			request.onsuccess = () => {
				const cursor = request.result;
				if (!cursor) return;
				const image = cursor.value;
				if (image.contentRevision === record.contentRevision && image.pageNumber === pageNumber) {
					for (const warning of image.aiWarnings || []) entries.push({ ...warning, imageNumber: image.imageNumber });
				}
				cursor.continue();
			};
			transaction.oncomplete = () => resolve(entries);
			transaction.onabort = () => reject(transaction.error);
		});
		if (record.imageCount > 0) {
			const result = await window.processPdfOcr(database, record.hash, pageNumber, checkCurrent, signal);
			checkCurrent();
			warnings.push(...(result?.warnings || []));
			if (result?.skipped) warnings.push({ stage: 'OCR', message: result.reason });
		}
		checkCurrent();
		let pageLanguage;
		try {
			pageLanguage = await window.contentEmbeddings?.preparePage(database, record.hash, pageNumber, checkCurrent, signal);
		} catch (error) {
			checkCurrent();
			if (!error.aiStage || error.name === 'AbortError') throw error;
			warnings.push({ stage: 'Language detection', message: `${error.name}: ${error.message}` });
		}
		if (pageLanguage) {
			const segments = [{ source: 'pdfjs', number: pageNumber }, ...pageLanguage.imageNumbers.map(number => ({ source: 'ocr', number }))];
			for (const segment of segments) {
				checkCurrent();
				try {
					await window.contentEmbeddings.indexContent(database, record.hash, segment.source, checkCurrent, signal, segment.number, pageLanguage);
				} catch (error) {
					checkCurrent();
					if (!error.aiStage || error.name === 'AbortError') throw error;
					warnings.push({ stage: error.aiStage, imageNumber: segment.source === 'ocr' ? segment.number : undefined,
						message: `${error.name}: ${error.message}` });
				}
			}
		}
		checkCurrent();
		await new Promise((resolve, reject) => {
			const transaction = database.transaction(['pageText', 'documentText'], 'readwrite');
			const store = transaction.objectStore('pageText');
			const documents = transaction.objectStore('documentText');
			const documentRequest = documents.get(record.hash);
			documentRequest.onsuccess = () => {
				try {
					checkCurrent();
					if (documentRequest.result?.contentRevision !== record.contentRevision) return;
					const aiWarnings = (documentRequest.result.aiWarnings || []).filter(warning => warning.pageNumber !== pageNumber);
					for (const warning of warnings) aiWarnings.push({ ...warning, pageNumber });
					documents.put({ ...documentRequest.result, aiWarnings });
				} catch (error) { reject(error); transaction.abort(); }
			};
			const request = store.get([record.hash, pageNumber]);
			request.onsuccess = () => {
				try {
					checkCurrent();
					if (request.result?.contentRevision === record.contentRevision) store.put({ ...request.result, pipelineComplete: true });
				} catch (error) { reject(error); transaction.abort(); }
			};
			transaction.oncomplete = resolve;
			transaction.onabort = () => reject(transaction.error);
		});
		checkCurrent();
		document.dispatchEvent(new CustomEvent('pdf-embedding-model-progress', { detail: { status: 'model-ready' } }));
		emit('pdf-document-processing', { documentHash: record.hash });
	}

	async function openFile(file, selection, force = false, signal) {
		const checkCurrent = () => {
			assertCurrent(selection);
			signal.throwIfAborted();
		};
		let loadingTask = null;
		let hash;
		let imageWorker = null;
		let destruction = null;
		let interrupt;
		const interrupted = new Promise((resolve, reject) => {
			interrupt = () => {
				reject(signal.reason);
				if (loadingTask) destruction = loadingTask.destroy();
			};
		});
		signal.addEventListener('abort', interrupt, { once: true });
		try {
		checkCurrent();
		if (file.source === 'project') {
			file = await Promise.race([window.pdfProjectAccess.read(file.documentHash || file.hash), interrupted]);
			checkCurrent();
		}
		const isImage = file.type.startsWith('image/');
		const isText = file.type === 'text/plain';
		const isRtf = file.type === 'application/rtf';
		const isDoc = file.type === 'application/msword';
		const isDocx = file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
		const isOdt = file.type === 'application/vnd.oasis.opendocument.text';
		const isPpt = file.type === 'application/vnd.ms-powerpoint';
		const isPptx = file.type === 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
		const isOdp = file.type === 'application/vnd.oasis.opendocument.presentation';
		const isPresentation = isPpt || isPptx || isOdp;
		const isXls = file.type === 'application/vnd.ms-excel';
		const isXlsx = file.type === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
		if (!(file instanceof File) || (!isImage && !isText && !isRtf && !isDoc && !isDocx && !isOdt && !isPresentation && !isXls && !isXlsx && !file.type.includes('pdf'))) throw new Error('Unsupported cached file type.');
		emit('pdf-parser-start', { filename: file.name });
		const buffer = await Promise.race([file.arrayBuffer(), interrupted]);
		checkCurrent();
		hash = file.documentHash;
		if (!hash) {
			const digest = await Promise.race([crypto.subtle.digest('SHA-256', buffer), interrupted]);
			hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
		}
		checkCurrent();
		await setDocumentProcessingStatus(hash, 'processing', selection);
		checkCurrent();
		if (file.source !== 'project' && !sourceUrls.has(hash)) sourceUrls.set(hash, URL.createObjectURL(new Blob([file], { type: file.type || 'application/pdf' })));
		const completedPages = new Set();
		const stored = await readDocument(hash, force ? undefined : completedPages);
		checkCurrent();
		console.log(`[PDFParser] file-opened | filename=${JSON.stringify(file.name)} | hash=${hash} | bytes=${file.size} | completedPages=${completedPages.size}`);
		if (!force && stored?.complete && stored.textVersion === TEXT_VERSION &&
			(!(isDoc || isDocx || isOdt || file.type.includes('pdf')) || stored.ocrGeometryVersion === 1) &&
			(!(isDoc || isDocx || isOdt) || stored.wordPaginationVersion === (isOdt ? 3 : isDocx ? 2 : 1)) &&
			(!isPresentation || stored.presentationVersion === 1) &&
			(!(isXls || isXlsx) || Array.isArray(stored.sheetNames))) {
			await saveDocument({ ...stored, filename: file.name, relativePath: file.webkitRelativePath || file.relativePath || file.name }, [], selection);
			const record = await sendStoredDocument(hash, selection);
			for (let pageNumber = 1; pageNumber <= record.pageCount; pageNumber++) {
				if (completedPages.has(pageNumber)) continue;
				await processPage(record, pageNumber, selection, signal);
			}
			emit('pdf-parser-complete', { record, fromCache: true });
			return record;
		}
		if (isDoc || isDocx || isOdt || isPresentation) {
			const format = isPresentation ? (isOdp ? 'ODP' : isPptx ? 'PPTX' : 'PPT') : isOdt ? 'ODT' : isDocx ? 'DOCX' : 'DOC';
			emit('pdf-parser-progress', { currentPage: 0, totalPages: 0, status: (greekUI ? `Σελιδοποίηση ${format}` : `${format} pagination`) });
			const pages = await Promise.race([
				isPresentation ? window.extractPresentationDocument(buffer, format.toLowerCase(), checkCurrent)
					: window.extractWordDocument(buffer, isOdt ? 'odt' : isDocx, checkCurrent, signal), interrupted
			]);
			checkCurrent();
			const record = {
				hash, filename: file.name, relativePath: file.webkitRelativePath || file.relativePath || file.name,
				type: file.type, contentFormat: 'Plain Text', textVersion: TEXT_VERSION,
				contentRevision: crypto.randomUUID(), parser: isPresentation ? (isOdp ? 'odp' : 'web-ppt') : isOdt ? 'webodf' : isDocx ? 'mammoth' : 'jsdoc', ocrGeometryVersion: 1,
				...(isPresentation ? { presentationVersion: 1 } : { wordPaginationVersion: isOdt ? 3 : isDocx ? 2 : 1 }), pageCount: pages.length,
				processedPages: 0, imageCount: 0, complete: false,
				createdAt: stored?.createdAt || new Date().toISOString()
			};
			await saveDocument(record, [], selection, true);
			emit('pdf-document-opened', { record, viewId: crypto.randomUUID(), sourceUrl: sourceUrls.get(hash), fromCache: false });
			for (let pageNumber = 1; pageNumber <= pages.length; pageNumber++) {
				checkCurrent();
				const extracted = pages[pageNumber - 1];
				record.imageCount += extracted.images.length;
				record.processedPages = pageNumber;
				await saveDocument(record, extracted.images, selection, false, extracted.text);
				await processPage(record, pageNumber, selection, signal);
				emit('pdf-parser-progress', { currentPage: pageNumber, totalPages: record.pageCount, imageCount: record.imageCount });
				console.log(`[DocumentParser] page-complete | format=${format} | filename=${JSON.stringify(file.name)} | page=${pageNumber}/${record.pageCount} | characters=${extracted.text.length} | images=${extracted.images.length}`);
			}
			record.complete = true;
			record.updatedAt = new Date().toISOString();
			await saveDocument(record, [], selection);
			const committed = await sendStoredDocument(hash, selection);
			checkCurrent();
			emit('pdf-parser-complete', { record: committed, fromCache: false });
			return committed;
		}
		if (isText || isRtf || isXls || isXlsx) {
			const parser = isXls || isXlsx ? 'sheetjs' : isRtf ? 'rtf' : 'text';
			const format = isXlsx ? 'XLSX' : isXls ? 'XLS' : isRtf ? 'RTF' : 'Text';
			emit('pdf-parser-progress', { currentPage: 0, totalPages: 1, status: (greekUI ? `Ανάλυση ${format}` : `${format} parsing`) });
			let text;
			let sheetNames;
			const texts = [];
			let images = [];
			if (isXls || isXlsx) {
				// XLSX and XLS use cell text only. Image extraction and OCR are intentionally unsupported.
				await new Promise(resolve => setTimeout(resolve, 0));
				checkCurrent();
				const workbook = XLSX.read(buffer, { type: 'array' });
				sheetNames = workbook.SheetNames;
				// SheetNames includes hidden sheets; read every sheet in workbook order.
				for (let sheetIndex = 0; sheetIndex < workbook.SheetNames.length; sheetIndex++) {
					const sheetName = workbook.SheetNames[sheetIndex];
					const status = `${format} · ${greekUI ? 'Φύλλο' : 'Sheet'} ${sheetIndex + 1}/${workbook.SheetNames.length} · ${sheetName}`;
					emit('pdf-parser-progress', { currentPage: sheetIndex, totalPages: workbook.SheetNames.length, status });
					await new Promise(resolve => setTimeout(resolve, 0));
					checkCurrent();
					const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { header: 1, raw: false, blankrows: false, defval: '' });
					const lines = [];
					for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
						lines.push(rows[rowIndex].map(value => window.textCleaner.clean(String(value))).join(' '));
						if ((rowIndex + 1) % 500 === 0 || rowIndex === rows.length - 1) {
							emit('pdf-parser-progress', {
								currentPage: sheetIndex + (rowIndex + 1) / rows.length, totalPages: workbook.SheetNames.length,
								status: `${status} · ${greekUI ? 'Γραμμές' : 'Rows'} ${rowIndex + 1}/${rows.length}`
							});
							await new Promise(resolve => setTimeout(resolve, 0));
							checkCurrent();
						}
					}
					texts.push(lines.join('\n'));
					console.log(`[SheetJSParser] sheet-complete | format=${format} | sheet=${JSON.stringify(sheetName)} | number=${sheetIndex + 1}/${workbook.SheetNames.length} | rows=${rows.length}`);
				}
				emit('pdf-parser-progress', { currentPage: workbook.SheetNames.length, totalPages: workbook.SheetNames.length, status: (greekUI ? `${format} · Αποθήκευση κειμένου` : `${format} · Saving text`) });
			} else {
				text = isRtf ? window.textCleaner.clean(window.rtfParser.parse(buffer)) : window.textFile.clean(window.textFile.decode(buffer));
				texts.push(text);
			}
			checkCurrent();
			const record = {
				hash, filename: file.name, relativePath: file.webkitRelativePath || file.relativePath || file.name,
				type: file.type, contentFormat: 'Plain Text', textVersion: TEXT_VERSION,
				contentRevision: crypto.randomUUID(), parser,
				...(sheetNames ? { sheetNames } : {}),
				pageCount: texts.length, processedPages: 0, imageCount: 0, complete: false,
				createdAt: stored?.createdAt || new Date().toISOString()
			};
			await saveDocument(record, [], selection, true);
			checkCurrent();
			emit('pdf-document-opened', { record, viewId: crypto.randomUUID(), sourceUrl: sourceUrls.get(hash), fromCache: false });
			for (let index = 0; index < texts.length; index++) {
				checkCurrent();
				record.processedPages = index + 1;
				await saveDocument(record, images, selection, false, texts[index]);
				await processPage(record, index + 1, selection, signal);
			}
			record.imageCount = images.length;
			record.complete = true;
			record.updatedAt = new Date().toISOString();
			await saveDocument(record, [], selection);
			const committed = await sendStoredDocument(hash, selection);
			checkCurrent();
			console.log(`[TextParser] complete | filename=${JSON.stringify(file.name)} | relativePath=${JSON.stringify(record.relativePath)} | sourceBytes=${buffer.byteLength} | sections=${texts.length}`);
			emit('pdf-parser-complete', { record: committed, fromCache: false });
			return committed;
		}
		if (isImage) {
			const record = {
				hash, filename: file.name, relativePath: file.webkitRelativePath || file.relativePath || file.name,
				type: file.type, contentFormat: 'Plain Text', textVersion: TEXT_VERSION,
				contentRevision: crypto.randomUUID(), parser: 'image',
				pageCount: 1, processedPages: 0, imageCount: 0, complete: false,
				createdAt: stored?.createdAt || new Date().toISOString()
			};
			await saveDocument(record, [], selection, true);
			checkCurrent();
			emit('pdf-document-opened', { record, viewId: crypto.randomUUID(), sourceUrl: sourceUrls.get(hash), fromCache: false });
			emit('pdf-parser-progress', { currentPage: 0, totalPages: 1, status: (greekUI ? 'Ανίχνευση προσανατολισμού εικόνας' : 'Detecting image orientation') });
			let parserFile = file;
			if (file.type === 'image/svg+xml') {
				const imageUrl = URL.createObjectURL(file);
				try {
					const svgImage = new Image();
					svgImage.src = imageUrl;
					await svgImage.decode();
					checkCurrent();
					const canvas = new OffscreenCanvas(svgImage.naturalWidth, svgImage.naturalHeight);
					canvas.getContext('2d').drawImage(svgImage, 0, 0);
					const blob = await canvas.convertToBlob({ type: 'image/png' });
					parserFile = new File([blob], file.name, { type: blob.type, lastModified: file.lastModified });
				} finally { URL.revokeObjectURL(imageUrl); }
				checkCurrent();
			}
			const image = await window.pdfWorkers.orientImage(parserFile, signal);
			checkCurrent();
			record.processedPages = 1;
			record.imageCount = 1;
			record.complete = true;
			record.updatedAt = new Date().toISOString();
			await saveDocument(record, [image], selection, false, `${image.startMarker}\n${image.endMarker}`);
			await processPage(record, 1, selection, signal);
			const committed = await sendStoredDocument(hash, selection);
			checkCurrent();
			emit('pdf-parser-complete', { record: committed, fromCache: false });
			return committed;
		}
		const pdfJs = await Promise.race([loadPdfJs(), interrupted]);
		checkCurrent();
		loadingTask = pdfJs.getDocument({ data: new Uint8Array(buffer), wasmUrl: new URL('pdfjs-wasm/', document.baseURI).href, useWorkerFetch: false, isEvalSupported: false, stopAtErrors: true });
		let committedRecord;
			const pdf = await Promise.race([loadingTask.promise, interrupted]);
			checkCurrent();
			const resume = !force && stored?.textVersion === TEXT_VERSION && stored.ocrGeometryVersion === 1;
			const record = resume ? { ...stored } : {
				hash, filename: file.name, relativePath: file.webkitRelativePath || file.relativePath || file.name, type: 'application/pdf', contentFormat: 'Plain Text', textVersion: TEXT_VERSION,
				contentRevision: crypto.randomUUID(), parser: 'pdfjs', ocrGeometryVersion: 1,
				pageCount: pdf.numPages, processedPages: 0, imageCount: 0, complete: false,
				createdAt: stored?.createdAt || new Date().toISOString()
			};
			await saveDocument(record, [], selection, !resume);
			const { text, ...metadata } = record;
			emit('pdf-document-opened', { record: metadata, viewId: crypto.randomUUID(), sourceUrl: sourceUrls.get(hash), fromCache: false });
			for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
				checkCurrent();
				if (pageNumber <= record.processedPages) {
					if (completedPages.has(pageNumber)) continue;
					await processPage(record, pageNumber, selection, signal);
					continue;
				}
				const page = await Promise.race([pdf.getPage(pageNumber), interrupted]);
				try {
					const extracted = await Promise.race([window.extractPdfPage(page, pdfJs, record.imageCount + 1, checkCurrent, signal), interrupted]);
					checkCurrent();
					record.imageCount += extracted.images.length;
					record.processedPages = pageNumber;
					await saveDocument(record, extracted.images, selection, false, extracted.text);
					await processPage(record, pageNumber, selection, signal);
					emit('pdf-parser-progress', { currentPage: pageNumber, totalPages: record.pageCount, imageCount: record.imageCount });
				} finally {
					page.cleanup();
				}
			}
			record.complete = true;
			record.updatedAt = new Date().toISOString();
			await saveDocument(record, [], selection);
			committedRecord = await sendStoredDocument(hash, selection);
		checkCurrent();
		emit('pdf-parser-complete', { record: committedRecord, fromCache: false });
		return committedRecord;
		} finally {
			signal.removeEventListener('abort', interrupt);
			imageWorker?.terminate();
			if (loadingTask) await (destruction || loadingTask.destroy());
		}
	}

	window.openSearchDatabase = openDatabase;
	window.runPdfCommand = (name, detail = {}) => {
		if (name === 'skip-file') {
			if (skippableAttempt && skippableAttempt === detail.attempt && processingDocumentHash === detail.documentHash) {
				skippableAttempt = null;
				processingController.abort(userSkip);
			}
			return;
		}
		if (name === 'read-processing-state') {
			return loadProcessingState().then(processingStateChanged)
				.catch(error => emit('pdf-parser-error', { message: error.message }));
		}
		if (name === 'processing-action') name = 'refresh-indexing';
		const command = { ...detail, name };
		console.log(`[PDFParser] command-received | command=${name} | filename=${JSON.stringify(detail.file?.name)} | bytes=${detail.file?.size || 0}`);
		if (!['open-files', 'retry-file', 'refresh-indexing', 'restore-document', 'sync-sources', 'read-image', 'clear-active'].includes(command.name)) return;
		if (command.name === 'refresh-indexing') {
			generation++;
			processingController?.abort(new DOMException('PDF processing cancelled', 'AbortError'));
			parsingQueue.length = 0;
			batchActive = false;
		}
		processingStateChanged();
		const selection = generation;
		const preparesFiles = ['open-files', 'retry-file', 'refresh-indexing'].includes(command.name);
		if (preparesFiles) {
			preparing++;
			processingStateChanged();
			if (!batchActive) {
				batchActive = true;
				batchId = crypto.randomUUID();
				processingStateChanged();
				emit('pdf-batch-start');
			}
		}
		commandQueue = commandQueue.then(async () => {
			await loadProcessingState();
			assertCurrent(selection);
			if (command.name === 'refresh-indexing') {
				await processingTask;
				assertCurrent(selection);
			}
			if (command.name === 'open-files') {
				const files = Array.from(command.files);
				if (!files.length) return;
				emit('pdf-parser-start');
				emit('pdf-parser-progress', { currentPage: 0, totalPages: files.length, status: greekUI ? `Προετοιμασία αρχείων 0 από ${files.length}` : `Preparing files 0 of ${files.length}` });
				await window.pdfSourceCache.add(files, () => assertCurrent(selection), (current, total) => {
					emit('pdf-parser-progress', { currentPage: current, totalPages: total, status: greekUI ? `Προετοιμασία αρχείων ${current} από ${total}` : `Preparing files ${current} of ${total}` });
				});
				assertCurrent(selection);
				await restoreActiveDocument(selection);
			} else if (command.name === 'retry-file') {
				const entry = activeSelection.find(item => item.hash === command.documentHash);
				const failedRecord = entry && await readDocument(entry.hash);
				if (!failedRecord?.failed) return;
				let source = entry;
				if (entry.source === 'user') {
					source = await window.pdfSourceCache.readFile(entry.hash);
					source.documentHash = entry.hash;
					source.source = 'user';
				}
				assertCurrent(selection);
				await setDocumentProcessingStatus(entry.hash, 'waiting', selection);
				processFiles([source], selection, failedRecord.failureReason !== 'user-skipped' || needsVersionReindex(failedRecord));
			} else if (command.name === 'restore-document' || command.name === 'sync-sources') {
				await restoreActiveDocument(selection);
			} else if (command.name === 'read-image') {
				const database = await openDatabase();
				const image = await new Promise((resolve, reject) => {
					const transaction = database.transaction('images');
					const request = transaction.objectStore('images').get([command.documentHash, command.imageNumber]);
					transaction.oncomplete = () => resolve(request.result);
					transaction.onabort = () => reject(transaction.error);
				});
				assertCurrent(selection);
				if (!image) throw new Error('Image not found.');
				emit('pdf-image-ready', { image });
			} else if (command.name === 'clear-active') {
				await window.pdfSourceCache.clear();
			} else if (command.name === 'refresh-indexing') {
				console.log(`[PDFParser] database-delete-start | database=${DATABASE_NAME}`);
				emit('pdf-database-delete-start');
				stateReady = null;
				await stateWrites;
				if (databasePromise) {
					(await databasePromise).close();
					console.log(`[PDFParser] database-delete-connection-closed | database=${DATABASE_NAME}`);
				}
				databasePromise = null;
				const name = DATABASE_NAME;
				await new Promise((resolve, reject) => {
					const request = indexedDB.deleteDatabase(name);
					console.log(`[PDFParser] database-delete-requested | database=${name}`);
					request.onsuccess = () => {
						console.log(`[PDFParser] database-delete-success | database=${name}`);
						resolve();
					};
					request.onerror = () => {
						console.error(`[PDFParser] database-delete-failed | database=${name} | error=${request.error?.name} | message=${request.error?.message}`);
						reject(request.error);
					};
					request.onblocked = () => {
						console.warn(`[PDFParser] database-delete-blocked | database=${name} | message=Another app window still has the database open`);
						emit('pdf-parser-progress', { status: (greekUI ? 'Κλείστε τα υπόλοιπα παράθυρα της εφαρμογής για να διαγραφεί η βάση δεδομένων.' : 'Close other app windows to delete the database.') });
					};
				});
				emit('pdf-database-deleted');
				assertCurrent(selection);
				batchId = crypto.randomUUID();
				await loadProcessingState();
				await window.pdfProjectAccess.refresh(true);
				await restoreActiveDocument(selection);
			}
		}).catch((error) => {
			if (selection !== generation || error.name === 'AbortError') return;
			console.error(`[PDFParser] command-failed | command=${command.name} | message=${error.message}`);
			if (command.name === 'retry-file') trigger_error(`${error.name}: ${error.message}`);
			const eventName = command.name === 'refresh-indexing' ? 'pdf-database-delete-error'
				: command.name === 'clear-active' ? 'active-document-clear-error'
					: ['restore-document', 'read-image'].includes(command.name) ? 'pdf-document-error' : 'pdf-parser-error';
			emit(eventName, { message: error.message });
		}).finally(() => {
			if (preparesFiles) {
				preparing--;
				processPendingFiles();
			}
			processingStateChanged();
		});
		return commandQueue;
	};

	document.addEventListener('pdf-sources-changed', () => window.runPdfCommand('sync-sources'));

	window.addEventListener('pagehide', () => {
		generation++;
		parsingQueue.length = 0;
		batchActive = false;
		for (const url of sourceUrls.values()) URL.revokeObjectURL(url);
		sourceUrls.clear();
	});
})();
