(() => {

const DATABASE_NAME = 'ceres-pdf-search';
const TEXT_VERSION = 6;
const OCR_VERSION = 2;
const LANGUAGE_CODES = {
	bg: 'bul', da: 'dan', en: 'eng', fr: 'fra', de: 'deu', el: 'ell',
	he: 'heb', iw: 'heb', hu: 'hun', id: 'ind', in: 'ind', ja: 'jpn',
	pt: 'por', ro: 'ron', es: 'spa', tr: 'tur'
};
let database = null;
let recognizer = null;
const recognizerFailures = new Map();
document.addEventListener('pdf-batch-start', () => recognizerFailures.clear());
let languages = '';
let stopped = false;
let currentJob = null;
let assertCurrent = null;

function emit(name, detail = {}) {
	assertCurrent();
	if (name === 'pdf-ocr-progress') {
		const transaction = database.transaction('processingState', 'readwrite');
		transaction.objectStore('processingState').put(detail, 'ocr-progress');
		transaction.onabort = () => console.error(`[PDFOCR] progress-save-failed | message=${transaction.error?.message}`);
	}
	document.dispatchEvent(new CustomEvent(name, { detail }));
}

async function readRow(key) {
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(['documentText', 'images', 'ocrText']);
		const imageRequest = transaction.objectStore('images').get(key);
		const documentRequest = transaction.objectStore('documentText').get(key[0]);
		const ocrRequest = transaction.objectStore('ocrText').get(key);
		let cachedRecognition = null;
		imageRequest.onsuccess = () => {
			if (!imageRequest.result) return;
			const request = transaction.objectStore('ocrText').index('imageHash').getAll(imageRequest.result.imageHash);
			request.onsuccess = () => {
				cachedRecognition = request.result.find(row => row.status === 'complete' && row.version === OCR_VERSION && row.languages === languages);
			};
		};
		transaction.oncomplete = () => resolve({ image: imageRequest.result, document: documentRequest.result, ocr: ocrRequest.result, cachedRecognition });
		transaction.onabort = () => reject(transaction.error);
	});
}

async function saveRecognition(image, rawText, layout) {
	// Store OCR text using the shared document cleanup.
	rawText = window.textCleaner.clean(rawText);
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(['documentText', 'images', 'ocrText', 'ocrLayout'], 'readwrite');
		const documents = transaction.objectStore('documentText');
		const images = transaction.objectStore('images');
		const documentRequest = documents.get(image.documentHash);
		const imageRequest = images.get([image.documentHash, image.imageNumber]);
		let result = null;
		imageRequest.onsuccess = () => {
			try {
				assertCurrent();
				const document = documentRequest.result;
				const currentImage = imageRequest.result;
				if (stopped || !document || !currentImage || document.contentRevision !== image.contentRevision ||
					currentImage.contentRevision !== image.contentRevision || currentImage.imageHash !== image.imageHash) return;
				const completedAt = new Date().toISOString();
				transaction.objectStore('ocrLayout').put({ ...layout, imageHash: image.imageHash, languages, version: OCR_VERSION });
				transaction.objectStore('ocrText').put({
					documentHash: image.documentHash, imageNumber: image.imageNumber, pageNumber: image.pageNumber,
					contentRevision: image.contentRevision, imageHash: image.imageHash,
					text: rawText, status: 'complete', version: OCR_VERSION, languages, completedAt,
					empty: rawText.trim().length === 0
				});
				document.ocrUpdatedAt = completedAt;
				document.searchRevision = (document.searchRevision || 0) + 1;
				documents.put(document);
				result = document;
			} catch (error) {
				reject(error);
				transaction.abort();
			}
		};
		transaction.oncomplete = () => resolve(result);
		transaction.onabort = () => reject(transaction.error);
	});
}

async function saveFailure(image, message) {
	return new Promise((resolve, reject) => {
		const transaction = database.transaction(['images', 'ocrText'], 'readwrite');
		const store = transaction.objectStore('images');
		const request = store.get([image.documentHash, image.imageNumber]);
		request.onsuccess = () => {
			try { assertCurrent(); } catch (error) { reject(error); transaction.abort(); return; }
			if (stopped) return;
			const current = request.result;
			if (!current || current.contentRevision !== image.contentRevision || current.imageHash !== image.imageHash) return;
			transaction.objectStore('ocrText').put({
				documentHash: image.documentHash, imageNumber: image.imageNumber, pageNumber: image.pageNumber,
				contentRevision: image.contentRevision, imageHash: image.imageHash,
				status: 'error', message, attemptedAt: Date.now(), languages, version: OCR_VERSION
			});
		};
		transaction.oncomplete = resolve;
		transaction.onabort = () => reject(transaction.error);
	});
}

async function getRecognizer(signal, interrupted) {
	if (recognizer) return recognizer;
	if (recognizerFailures.has(languages)) throw recognizerFailures.get(languages);
	const creation = (async () => {
		const languageData = await Promise.all(languages.split('+').map(async code => ({
			code, data: new Uint8Array(await loadPdfModel(
				remotePdfModels ? `https://tessdata.projectnaptha.com/4.0.0/${code}.traineddata.gz` : new URL(`../tessdata/${code}.traineddata.gz`, document.baseURI).href,
				{ remote: remotePdfModels },
				progress => {
					if (signal.aborted || stopped || !currentJob) return;
					emit('pdf-ocr-progress', { ...currentJob, languages: code, status: progress.status,
						percentage: progress.status === 'downloading-model' && progress.total ? Math.floor(progress.current / progress.total * 100) : null });
				}
			))
		})));
		signal.throwIfAborted();
		return Tesseract.createWorker(languageData, Tesseract.OEM.LSTM_ONLY, {
		workerPath: new URL('worker.min.js', document.baseURI).href,
		corePath: new URL('tesseract-core-simd.wasm.js', document.baseURI).href,
		langPath: new URL('../tessdata', document.baseURI).href,
		cacheMethod: 'none',
		workerBlobURL: false,
		logger: (message) => {
			console.log(`[OCRWorker] tesseract | languages=${languages} | imageHash=${currentJob?.imageHash || 'none'} | data=${JSON.stringify(message)}`);
			if (signal.aborted || stopped || !currentJob) return;
			try { assertCurrent(); } catch { return; }
			emit('pdf-ocr-progress', {
				...currentJob, languages, status: message.status,
				percentage: message.status === 'recognizing text' && Number.isFinite(message.progress) ? Math.round(message.progress * 100) : null
			});
		},
		errorHandler: (error) => console.error(`[OCRWorker] tesseract-error | message=${String(error)}`)
		});
	})().then(async worker => {
		if (signal.aborted) {
			await worker.terminate();
			throw signal.reason;
		}
		return worker;
	});
	try { recognizer = await Promise.race([creation, interrupted]); }
	catch (error) {
		if (signal.aborted) throw signal.reason;
		recognizerFailures.set(languages, error);
		throw error;
	}
	await Promise.race([recognizer.setParameters({ preserve_interword_spaces: '1', tessedit_pageseg_mode: Tesseract.PSM.AUTO }), interrupted]);
	return recognizer;
}

async function scan(documentHash, pageNumber, signal, interrupted) {
	let processed = 0;
	let errors = 0;
	const imageNumbers = [];
	const warnings = [];
	try {
		const keys = await Promise.race([new Promise((resolve, reject) => {
			const transaction = database.transaction('pageText');
			const request = transaction.objectStore('pageText').get([documentHash, pageNumber]);
			transaction.oncomplete = () => resolve(Array.from(
				(request.result?.text || '').matchAll(/\[Image START \| Number: (\d+) \| SHA-256: [a-f0-9]+\]/g),
				match => [documentHash, Number(match[1])]
			));
			transaction.onabort = () => reject(transaction.error);
		}), interrupted]);
		for (let index = 0; index < keys.length && !stopped; index++) {
			assertCurrent();
			const { image, document, ocr, cachedRecognition } = await Promise.race([readRow(keys[index]), interrupted]);
			assertCurrent();
			if (!image || !document || image.pageNumber !== pageNumber || document.textVersion !== TEXT_VERSION || image.contentRevision !== document.contentRevision) continue;
			const cached = ocr?.version === OCR_VERSION && ocr.contentRevision === image.contentRevision &&
				ocr.imageHash === image.imageHash && ocr.languages === languages;
			if (cached && ocr.status === 'complete') {
				imageNumbers.push(image.imageNumber);
				continue;
			}
			
			currentJob = { documentHash: image.documentHash, contentRevision: image.contentRevision, pageNumber, imageHash: image.imageHash, current: index + 1, total: keys.length };
			let aiOperation = false;
			try {
				if (cachedRecognition) {
					const layout = await new Promise((resolve, reject) => {
						const transaction = database.transaction('ocrLayout');
						const request = transaction.objectStore('ocrLayout').get([image.imageHash, languages, OCR_VERSION]);
						transaction.oncomplete = () => resolve(request.result);
						transaction.onabort = () => reject(transaction.error);
					});
					if (!layout) throw new Error('The cached OCR layout is missing. Reprocess this image.');
					const saved = await saveRecognition(image, cachedRecognition.text, layout);
					if (saved) {
						processed++;
						console.log(`[OCRWorker] cache-reused | imageHash=${image.imageHash} | documentHash=${image.documentHash} | imageNumber=${image.imageNumber} | languages=${languages}`);
						imageNumbers.push(image.imageNumber);
					}
					continue;
				}
				aiOperation = true;
				emit('pdf-ocr-progress', { ...currentJob, languages, status: 'starting', percentage: 0 });
				const digest = await Promise.race([crypto.subtle.digest('SHA-256', image.bytes), interrupted]);
				assertCurrent();
				const hash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
				if (hash !== image.imageHash) throw new Error('The cached image does not match its SHA-256.');
				const worker = await getRecognizer(signal, interrupted);
				if (stopped) break;
				let recognitionBytes = image.bytes;
				if (image.mimeType === 'image/webp') {
					const bitmap = await createImageBitmap(new Blob([image.bytes], { type: image.mimeType }));
					try {
						const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
						canvas.getContext('2d').drawImage(bitmap, 0, 0);
						recognitionBytes = await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer();
					} finally {
						bitmap.close();
					}
				}
				assertCurrent();
				const result = await Promise.race([worker.recognize(new Uint8Array(recognitionBytes), { rotateAuto: false }, {
					text: true, blocks: true, hocr: false, tsv: false, box: false, unlv: false, osd: false, pdf: false
				}), interrupted]);
				if (stopped) break;
				assertCurrent();
				if (typeof result.data.text !== 'string') throw new Error('Tesseract did not return plain text.');
				if (!Array.isArray(result.data.blocks) && result.data.text.trim()) throw new Error('Tesseract did not return OCR geometry.');
				const words = [];
				const cleanedText = window.textCleaner.clean(result.data.text);
				let searchOffset = 0;
				for (const block of result.data.blocks || []) {
					for (const paragraph of block.paragraphs) for (const line of paragraph.lines) for (const word of line.words) {
						const { x0, y0, x1, y1 } = word.bbox;
						const searchable = window.textCleaner.clean(word.text);
						const searchStart = searchable ? cleanedText.indexOf(searchable, searchOffset) : -1;
						const searchEnd = searchStart < 0 ? -1 : searchStart + searchable.length;
						if (searchStart >= 0) searchOffset = searchEnd;
						words.push({ text: word.text, confidence: word.confidence,
							searchStart, searchEnd,
							x: x0 / image.width, y: y0 / image.height,
							width: (x1 - x0) / image.width, height: (y1 - y0) / image.height });
					}
				}
				aiOperation = false;
				const saved = await saveRecognition(image, result.data.text, {
					width: image.width, height: image.height, data: result.data, words
				});
				if (!saved) continue;
				processed++;
				console.log(`[OCRWorker] text-committed | imageHash=${hash} | documentHash=${image.documentHash} | imageNumber=${image.imageNumber} | characters=${result.data.text.length} | language=${languages} | store=ocrText`);
				emit('pdf-ocr-progress', { ...currentJob, languages, status: 'saved', percentage: 100 });
				imageNumbers.push(image.imageNumber);
			} catch (error) {
				if (stopped) break;
				assertCurrent();
				if (!aiOperation) throw error;
				errors++;
				const message = `${error.name || 'Error'}: ${error.message || String(error)}`;
				warnings.push({ stage: 'OCR', imageNumber: image.imageNumber, message });
				await saveFailure(image, message);
				console.error(`[OCRWorker] image-failed | imageHash=${image.imageHash} | message=${message}`);
				emit('pdf-ocr-error', { ...currentJob, message });
			}
		}
		if (!stopped) {
			return { total: keys.length, current: keys.length, processed, errors, imageNumbers, warnings, enabled: true };
		}
	} catch (error) {
		if (!stopped) {
			assertCurrent();
			console.error(`[OCRWorker] scan-failed | message=${error.message}`);
			emit('pdf-ocr-error', { message: error.message, fatal: true });
		}
		throw error;
	} finally {
		currentJob = null;
	}
}

window.processPdfOcr = async (connection, documentHash, pageNumber, checkCurrent, signal) => {
	database = connection;
	assertCurrent = () => { checkCurrent(); signal.throwIfAborted(); };
	stopped = false;
	let summary = null;
	let termination = null;
	let interrupt;
	const interrupted = new Promise((resolve, reject) => {
		interrupt = () => {
			stopped = true;
			if (recognizer) termination = recognizer.terminate();
			reject(signal.reason);
		};
	});
	// Stop may arrive while settings or image data are loading, before recognition starts.
	interrupted.catch(() => {});
	signal.addEventListener('abort', interrupt, { once: true });
	try {
		signal.throwIfAborted();
		const savedLanguage = await Promise.race([getStorageData('.skia/language.txt'), interrupted]);
		assertCurrent();
		const selectedLanguage = String(savedLanguage || '').trim();
		const locale = (selectedLanguage && selectedLanguage !== 'auto' ? selectedLanguage : navigator.language).replace(/_/g, '-').toLowerCase();
		const primary = locale.split('-')[0];
		const language = primary === 'zh'
			? (/hant|-(tw|hk|mo)(-|$)/.test(locale) ? null : 'chi_sim')
			: LANGUAGE_CODES[primary];
		if (!language) {
			languages = '';
			console.log(`[PDFOCR] skipped | documentHash=${documentHash} | locale=${locale} | reason=unknown-language`);
			emit('pdf-language-warning', { documentHash, message: 'Unknown language. Select a language in Settings. OCR was skipped.' });
			// Skip this document without disabling OCR for later processing.
			summary = { enabled: true, skipped: true, reason: 'unknown-language', processed: 0, errors: 0 };
			return summary;
		}
		languages = language === 'eng' ? 'eng' : `eng+${language}`;
		console.log(`[PDFOCR] started | database=${DATABASE_NAME} | documentHash=${documentHash} | languages=${languages} | execution=sequential`);
		emit('pdf-ocr-progress', { documentHash, languages, status: 'starting', current: 0, total: 0, percentage: null });
		summary = await scan(documentHash, pageNumber, signal, interrupted);
		signal.throwIfAborted();
	} catch (error) {
		if (signal.aborted) throw signal.reason;
		else {
			assertCurrent();
			emit('pdf-ocr-error', { message: error.message, fatal: true });
			throw error;
		}
	} finally {
		signal.removeEventListener('abort', interrupt);
		stopped = true;
		if (recognizer) {
			try { await (termination || recognizer.terminate()); }
			catch (error) {
				if (summary) (summary.warnings ||= []).push({ stage: 'OCR', message: `${error.name}: ${error.message}` });
			}
		}
		recognizer = null;
		database = null;
		currentJob = null;
		if (summary) {
			console.log(`[PDFOCR] finished | documentHash=${documentHash} | enabled=${summary.enabled} | languages=${summary.enabled ? languages : 'none'} | images=${summary.total || 0} | processed=${summary.processed || 0} | errors=${summary.errors || 0}`);
			checkCurrent();
		}
	}
	return summary;
};
})();
