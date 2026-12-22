async function searchPage(database, page, query, signal, threshold) {
	const terms = [];
	const markers = /\[Image START \| Number: (\d+) \| SHA-256: ([a-f0-9]+)\]\s*\[Image END \| Number: \1 \| SHA-256: \2\]/g;
	let offset = 0;
	async function matches(text) {
		const scan = searchText.scan(text, query, threshold);
		while (!signal?.aborted) {
			const step = scan.next();
			if (step.done) return step.value;
			await new Promise(resolve => setTimeout(resolve, 0));
		}
		return [];
	}
	async function addText(end) {
		for (const hit of await matches(page.text.slice(offset, end))) {
			hit.start += offset;
			hit.end += offset;
			hit.id = `page:${hit.start}:${hit.end}`;
			hit.source = 'page';
			terms.push(hit);
		}
	}
	for (const marker of page.text.matchAll(markers)) {
		await addText(marker.index);
		if (signal?.aborted) return [];
		offset = marker.index + marker[0].length;
		const segment = Number(marker[1]);
		const row = await readSearchData(database, 'row', { store: 'ocrText', key: [page.documentHash, segment] });
		if (row?.status !== 'complete' || row.contentRevision !== page.contentRevision ||
			row.pageNumber !== page.pageNumber || row.imageHash !== marker[2]) continue;
		for (const hit of await matches(row.text)) {
			terms.push({ ...hit, id: `ocr:${segment}:${hit.id}`, source: 'ocr', segment });
		}
	}
	await addText(page.text.length);
	return terms;
}

function startDocumentSearch(database, text, threshold, signal, notify) {
	const documents = new Map();
	const query = searchText.normalize(text.trim());
	let timer;
	signal.addEventListener('abort', () => clearTimeout(timer), { once: true });

	function publish(record, pageNumber, terms) {
		if (!signal.aborted && terms.length) notify({ type: 'results', hash: record.hash, pageNumber, terms });
	}

	async function searchDocument(record) {
		const { hash, filename, contentRevision, processedPages = 0 } = record;
		let previous = documents.get(hash);
		if (!previous || previous.contentRevision !== contentRevision || previous.filename !== filename ||
			previous.processedPages > processedPages) {
			if (previous) notify({ type: 'reset-document', hash });
			previous = { contentRevision, filename, processedPages: 0 };
			documents.set(hash, previous);
			const name = (filename || record.relativePath || '').split(/[\\/]/).pop();
			const dot = name.lastIndexOf('.');
			publish(record, 0, searchText.matches(dot > 0 ? name.slice(0, dot) : name, query, threshold));
		}
		for (let pageNumber = previous.processedPages + 1; pageNumber <= processedPages; pageNumber++) {
			const page = await readSearchData(database, 'row', { store: 'pageText', key: [hash, pageNumber] });
			if (signal.aborted || !page || page.contentRevision !== contentRevision) return;
			publish(record, pageNumber, await searchPage(database, page, query, signal, threshold));
			if (signal.aborted) return;
			// Revisit pages whose OCR has not finished yet.
			if (page.imageCount && !page.pipelineComplete && !record.done && !record.failed) return;
			previous.processedPages = pageNumber;
		}
	}

	async function updateSelection() {
		let busy = false;
		try {
			const selection = await readSearchData(database, 'selection');
			if (signal.aborted) return;
			busy = selection.busy;
			const active = new Set(selection.records.map(record => record.hash));
			for (const hash of documents.keys()) {
				if (active.has(hash)) continue;
				documents.delete(hash);
				notify({ type: 'reset-document', hash });
			}
			for (const record of selection.records) {
				if (signal.aborted) return;
				const previous = documents.get(record.hash);
				if (previous && previous.contentRevision === record.contentRevision && previous.filename === record.filename &&
					previous.processedPages === (record.processedPages || 0)) continue;
				notify({ type: 'status', busy: true });
				try {
					await searchDocument(record);
				} catch (error) {
					notify({ type: 'error', message: `${record.filename}: ${error.name}: ${error.message} (code: ${error.code})` });
				}
			}
		} catch (error) {
			notify({ type: 'error', message: `${error.name}: ${error.message} (code: ${error.code})` });
		} finally {
			if (!signal.aborted) {
				notify({ type: 'status', busy });
				timer = setTimeout(updateSelection, busy ? 750 : 2000);
			}
		}
	}
	void updateSelection();
}
