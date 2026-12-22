const remotePdfModels = !self.desktopPlatform && !['localhost', '127.0.0.1', '[::1]'].includes(self.location.hostname);
const pdfModelMemory = new Map();

async function loadPdfModel(url, options, progress) {
	if (pdfModelMemory.has(url)) {
		progress({ status: 'loading-model' });
		return pdfModelMemory.get(url);
	}
	let cache = null;
	if (options.remote && 'caches' in self) {
		try {
			cache = await caches.open('pdf-search-models-v2');
		} catch (error) {
			if (error.name !== 'SecurityError' && error.name !== 'NotSupportedError') throw error;
			console.log(`[ModelLoader] browser-cache-unavailable | reason=${error.message}`);
		}
	}
	let response = cache ? await cache.match(url) : null;
	const downloading = !response && options.remote;
	progress({ status: downloading ? 'downloading-model' : 'loading-model' });
	if (!response) response = await fetch(url, { signal: AbortSignal.timeout(120000) });
	if (!response.ok) throw new Error(`Model unavailable: HTTP ${response.status} | url=${url}`);
	const total = options.bytes || Number(response.headers.get('content-length')) || 0;
	let buffer;
	if (downloading && response.body) {
		const reader = response.body.getReader();
		const chunks = [];
		let current = 0;
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			current += value.byteLength;
			progress({ status: 'downloading-model', current, total });
		}
		const bytes = new Uint8Array(current);
		let offset = 0;
		for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
		buffer = bytes.buffer;
	} else buffer = await response.arrayBuffer();
	if (!buffer.byteLength) throw new Error(`Empty model: ${url}`);
	if (options.bytes && buffer.byteLength !== options.bytes) throw new Error(`Model size mismatch | url=${url}`);
	if (options.sha256) {
		const digest = await crypto.subtle.digest('SHA-256', buffer);
		const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
		if (hash !== options.sha256) throw new Error(`Model SHA-256 mismatch | url=${url}`);
	}
	if (cache && downloading) {
		try {
			await cache.put(url, new Response(buffer));
		} catch (error) {
			if (!['QuotaExceededError', 'SecurityError', 'NotSupportedError'].includes(error.name)) throw error;
			console.log(`[ModelLoader] browser-cache-write-unavailable | url=${url} | reason=${error.message}`);
		}
	}
	pdfModelMemory.set(url, buffer);
	progress({ status: 'loading-model' });
	return buffer;
}

(() => {
	let pdfReady;
	let orientationModel;

	async function createWorker(name, options) {
		let osdBytes;
		if (remotePdfModels && name === 'image-parser-worker.js') {
			if (!orientationModel) orientationModel = loadPdfModel('https://tessdata.projectnaptha.com/4.0.0/osd.traineddata.gz', {
				remote: true
			}, progress => document.dispatchEvent(new CustomEvent('pdf-embedding-model-progress', {
				detail: { ...progress, model: 'OCR orientation' }
			}))).catch(error => {
				document.dispatchEvent(new CustomEvent('pdf-embedding-model-progress', {
					detail: { status: 'model-error', model: 'OCR orientation', error: error.message }
				}));
				throw error;
			});
			osdBytes = await orientationModel;
		}
		const worker = new Worker(new URL(name, document.baseURI), options);
		if (osdBytes) worker.postMessage({ osdBytes });

		return worker;
	}

	function loadPdf() {
		if (!pdfReady) pdfReady = import('./pdf.mjs').then(pdf => {
			pdf.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', document.baseURI).href;
			return pdf;
		});
		return pdfReady;
	}


 async function orientImage(file, signal) {
  signal.throwIfAborted();
  let worker;
  let abort;
  try {
   worker = await createWorker('image-parser-worker.js');
   signal.throwIfAborted();
   return await new Promise((resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => {
     if (data.type === 'model-progress') {
      document.dispatchEvent(new CustomEvent('pdf-embedding-model-progress', { detail: data }));
      return;
     }
     if (data.error) reject(Object.assign(new Error(data.error), { name: data.errorName || 'Error' }));
     else resolve(data.image);
    };
    worker.onerror = event => {
     const source = event.filename || new URL('image-parser-worker.js', document.baseURI).href;
     const position = event.lineno ? `:${event.lineno}:${event.colno || 0}` : '';
     const message = event.error?.message || event.message || 'The browser reported a worker error without a message.';
     reject(Object.assign(new Error(`${message} (${source}${position})`), { name: event.error?.name || 'Error' }));
    };
    worker.postMessage({ file });
   });
  } catch (error) {
   signal.throwIfAborted();
   if (error.name === 'AbortError') throw error;
   const bitmap = await createImageBitmap(file);
   const width = bitmap.width, height = bitmap.height;
   bitmap.close();
   const bytes = await file.arrayBuffer();
   const digest = await crypto.subtle.digest('SHA-256', bytes);
   const imageHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
   console.warn(`[Orientation] skipped | file=${JSON.stringify(file.name)} | error=${error.name}: ${error.message}`);
   return { pageNumber: 1, imageNumber: 1, sourceWidth: width, sourceHeight: height,
    width, height, bytes, imageHash, mimeType: file.type, pageRotation: 0, orientationApplied: false,
    aiWarnings: [{ stage: 'Orientation', message: `${error.name}: ${error.message}` }],
    startMarker: `[Image START | Number: 1 | SHA-256: ${imageHash}]`,
    endMarker: `[Image END | Number: 1 | SHA-256: ${imageHash}]` };
  } finally {
   if (abort) signal.removeEventListener('abort', abort);
   worker?.terminate();
   document.dispatchEvent(new CustomEvent('pdf-embedding-model-progress', { detail: { status: 'model-ready' } }));
  }
 }
 document.addEventListener('pdf-batch-start', () => { orientationModel = null; });

	window.pdfWorkers = { create: createWorker, loadPdf, orientImage };

})();
