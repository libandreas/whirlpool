// Optional search UI memory. Remove this script tag to disable it.
// Stores presentation data and a recovery hint for documents in disconnected folders.
// It never starts a worker or resumes a search.
(() => {
	const key = 'ceres-search-ui-memory-v1';
	let snapshot = { version: 1, input: '', query: '', threshold: 0.6, documents: {} };
	let timer = 0;
	let dirty = false;
	try {
		const saved = JSON.parse(localStorage.getItem(key));
		if (saved?.version === 1 && typeof saved.input === 'string' && typeof saved.query === 'string' &&
			Number.isFinite(saved.threshold) && saved.threshold >= 0.3 && saved.threshold <= 1 &&
			saved.documents && typeof saved.documents === 'object') snapshot = saved;
	} catch (error) {
		console.warn(`[SearchUIMemory] restore-failed | message=${error.message}`);
	}

	function save() {
		clearTimeout(timer);
		timer = 0;
		if (!dirty) return;
		try {
			localStorage.setItem(key, JSON.stringify(snapshot));
			dirty = false;
		} catch (error) {
			console.warn(`[SearchUIMemory] save-failed | message=${error.message}`);
		}
	}

	function changed() {
		dirty = true;
		if (!timer) timer = setTimeout(save, 300);
	}

	window.searchUiMemory = {
		displayRecords(records, selected) {
			snapshot.folders ||= {};
			if (snapshot.folder) {
				const directory = window.accessDirectories.find(directory => directory.handle.name === snapshot.folder.name);
				if (directory) snapshot.folders[directory.id] = snapshot.folder.records;
				delete snapshot.folder;
			}
			for (const id of Object.keys(snapshot.folders)) {
				if (!window.accessDirectories.some(directory => directory.id === id)) delete snapshot.folders[id];
			}
			const displayed = [];
			const byHash = new Map(records.map(record => [record.hash, record]));
			for (const record of records) {
				if (selected.has(record.hash) && (record.source || 'user') === 'user') {
					displayed.push({ ...record, source: 'user', viewKey: `user:${record.hash}` });
				}
			}
			for (const directory of window.accessDirectories) {
				const previous = snapshot.folders[directory.id] || [];
				const folderRecords = new Map();
				for (const record of previous) {
					const current = byHash.get(record.hash);
					if (!current) continue;
					if (directory.granted && !selected.has(record.hash)) continue;
					folderRecords.set(record.hash, { ...record, ...current, source: 'project',
						relativePath: current.relativePath || record.relativePath });
				}
				if (directory.granted) {
					for (const record of records) {
						if (!window.pdfProjectAccess.folderIds(record.hash).includes(directory.id)) continue;
						folderRecords.set(record.hash, { ...record, source: 'project',
							relativePath: window.pdfProjectAccess.relativePath(record.hash, directory.id) });
					}
				}
				snapshot.folders[directory.id] = Array.from(folderRecords.values());
				for (const record of snapshot.folders[directory.id] || []) {
					displayed.push({ ...record, source: 'project', folderId: directory.id,
						viewKey: `${directory.id}:${record.hash}`, previewOnly: !directory.granted });
				}
			}
			changed();
			return displayed;
		},
		disconnectedFolderRecords() {
			return window.accessDirectories.filter(directory => !directory.granted)
				.flatMap(directory => snapshot.folders?.[directory.id] || []);
		},
		hasPendingFolder(hash) {
			return window.accessDirectories.some(directory => !directory.granted && snapshot.folders?.[directory.id]?.some(record => record.hash === hash));
		},
		clearFolder() { delete snapshot.folder; snapshot.folders = {}; changed(); },
		read() { return { input: snapshot.input, query: snapshot.query, threshold: snapshot.threshold }; },
		updateInput(input) { snapshot.input = input; changed(); },
		begin(input, query, threshold) {
			snapshot = { ...snapshot, version: 1, input, query, threshold, documents: {} };
			changed();
		},
		setThreshold(threshold) {
			snapshot.threshold = threshold;
			snapshot.documents = {};
			changed();
		},
		savePage(record, pageNumber, terms) {
			let entry = snapshot.documents[record.hash];
			if (!entry || entry.contentRevision !== record.contentRevision) {
				entry = snapshot.documents[record.hash] = { contentRevision: record.contentRevision, pages: {} };
			}
			if (terms.length) entry.pages[pageNumber] = terms.map(({ id, term, match, allTermsOnPage, source, segment, start, end, before, after }) =>
				({ id, term, match, allTermsOnPage, source, segment, start, end, before, after }));
			else delete entry.pages[pageNumber];
			changed();
		},
		pages(record) {
			const entry = snapshot.documents[record.hash];
			if (!entry || entry.contentRevision !== record.contentRevision) return [];
			return Object.entries(entry.pages || {}).filter(([page, terms]) => Number.isInteger(Number(page)) && Number(page) >= 0 && Array.isArray(terms))
				.map(([page, terms]) => ({ pageNumber: Number(page), terms: terms.filter(result => typeof result.term === 'string' &&
					typeof result.id === 'string' && Number.isInteger(result.start) && Number.isInteger(result.end) &&
					typeof result.before === 'string' && typeof result.after === 'string' &&
					['exact', 'compound', 'abbreviation', 'prefix', 'damerau', 'trigram', 'semantic'].includes(result.match)) }));
		},
		forget(hash) { delete snapshot.documents[hash]; changed(); },
		clearResults() { snapshot.documents = {}; changed(); },
		retain(records) {
			const revisions = new Map(records.map(record => [record.hash, record.contentRevision]));
			for (const [hash, entry] of Object.entries(snapshot.documents)) {
				if (!revisions.has(hash) || revisions.get(hash) !== entry.contentRevision) {
					delete snapshot.documents[hash];
					changed();
				}
			}
		}
	};
	window.addEventListener('pagehide', save);
	document.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
})();
