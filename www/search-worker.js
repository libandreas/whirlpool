importScripts('search-text.js', 'search-data.js');

const documents = new Map();
let database;
let query;

function publish(record, pageNumber, terms) {
	if (!terms.length) return;
	self.postMessage({ type: 'results', id: query.id, hash: record.hash, pageNumber, terms });
}

async function searchPage(page) {
	const terms = [];
	const markers = /\[Image START \| Number: (\d+) \| SHA-256: ([a-f0-9]+)\]\s*\[Image END \| Number: \1 \| SHA-256: \2\]/g;
	let offset = 0;
	function addText(end) {
		for (const hit of searchText.exactMatches(page.text.slice(offset, end), query.text)) {
			hit.start += offset;
			hit.end += offset;
			hit.id = `page:${hit.start}:${hit.end}`;
			hit.source = 'page';
			terms.push(hit);
		}
	}
	for (const marker of page.text.matchAll(markers)) {
		addText(marker.index);
		offset = marker.index + marker[0].length;
		const segment = Number(marker[1]);
		const row = await readSearchData(database, 'row', { store: 'ocrText', key: [page.documentHash, segment] });
		if (row?.status !== 'complete' || row.contentRevision !== page.contentRevision ||
			row.pageNumber !== page.pageNumber || row.imageHash !== marker[2]) continue;
		for (const hit of searchText.exactMatches(row.text, query.text)) {
			terms.push({ ...hit, id: `ocr:${segment}:${hit.id}`, source: 'ocr', segment });
		}
	}
	addText(page.text.length);
	return terms;
}

async function updateSelection() {
	let busy = false;
	try {
		const selection = await readSearchData(database, 'selection');
		busy = selection.busy;
		const active = new Set(selection.records.map(record => record.hash));
		for (const hash of documents.keys()) {
			if (active.has(hash)) continue;
			documents.delete(hash);
			self.postMessage({ type: 'reset-document', id: query.id, hash });
		}
		for (const record of selection.records) {
			const { hash, filename, contentRevision, processedPages = 0 } = record;
			let previous = documents.get(hash);
			if (previous && previous.contentRevision === contentRevision && previous.filename === filename &&
				previous.processedPages === processedPages) continue;
			self.postMessage({ type: 'status', id: query.id, busy: true });
			try {
				if (!previous || previous.contentRevision !== contentRevision || previous.filename !== filename ||
					previous.processedPages > processedPages) {
					if (previous) self.postMessage({ type: 'reset-document', id: query.id, hash });
					previous = { contentRevision, filename, processedPages: 0 };
					documents.set(hash, previous);
					const name = (filename || record.relativePath || '').split(/[\\/]/).pop();
					const dot = name.lastIndexOf('.');
					publish(record, 0, searchText.exactMatches(dot > 0 ? name.slice(0, dot) : name, query.text));
				}
				for (let pageNumber = previous.processedPages + 1; pageNumber <= processedPages; pageNumber++) {
					const page = await readSearchData(database, 'row', { store: 'pageText', key: [hash, pageNumber] });
					if (!page || page.contentRevision !== contentRevision) break;
					publish(record, pageNumber, await searchPage(page));
					// The parser commits native text before recognition finishes. Revisit this page until both are ready.
					if (page.imageCount && !page.pipelineComplete && !record.done && !record.failed) break;
					previous.processedPages = pageNumber;
				}
			} catch (error) {
				self.postMessage({ type: 'error', id: query.id, message: `${filename}: ${error.name}: ${error.message}` });
			}
		}
	} catch (error) {
		self.postMessage({ type: 'error', id: query.id, message: `${error.name}: ${error.message}` });
	} finally {
		self.postMessage({ type: 'status', id: query.id, busy });
		setTimeout(updateSelection, busy ? 750 : 2000);
	}
}

// Each submission creates its own worker, terminated when the query changes.
self.onmessage = ({ data }) => {
	query = { id: data.id, text: searchText.normalize(data.text.trim()) };
	const request = indexedDB.open(searchText.databaseName, searchText.databaseVersion);
	request.onupgradeneeded = () => request.transaction.abort();
	request.onsuccess = () => {
		database = request.result;
		database.onversionchange = () => { database.close(); self.close(); };
		updateSelection();
	};
	request.onerror = () => {
		self.postMessage({ type: 'error', id: query.id, message: `${request.error.name}: ${request.error.message}` });
		self.postMessage({ type: 'status', id: query.id, busy: false });
		self.close();
	};
};
