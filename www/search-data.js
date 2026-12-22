// Shared read transactions for the search worker and the page bridge.
function readSearchData(database, operation, args) {
	return new Promise((resolve, reject) => {
		let transaction;
		let result;
		if (operation === 'selection') {
			transaction = database.transaction(['processingState', 'documentText']);
			const selection = transaction.objectStore('processingState').get('active-selection');
			const state = transaction.objectStore('processingState').get('current');
			const records = [];
			selection.onsuccess = () => {
				for (const hash of selection.result || []) {
					const read = transaction.objectStore('documentText').get(hash);
					read.onsuccess = () => {
						if (read.result && (!read.result.source || ['user', 'project'].includes(read.result.source))) records.push(read.result);
					};
				}
			};
			result = () => ({ records: records.sort((a, b) => a.selectionIndex - b.selectionIndex), busy: Boolean(state.result?.busy || state.result?.preparing) });
		} else if (operation === 'language') {
			transaction = database.transaction(['pageText', 'embeddingState']);
			const page = transaction.objectStore('pageText').get([args.hash, args.page]);
			const state = transaction.objectStore('embeddingState').get([args.hash, args.source, args.segment]);
			result = () => ({ pageLanguage: page.result?.embeddingLanguage, indexState: state.result });
		} else if (operation === 'terms') {
			transaction = database.transaction('documentTerms');
			const request = transaction.objectStore('documentTerms').getAll(IDBKeyRange.bound(args.lower, args.upper, args.open), 32);
			result = () => request.result;
		} else if (operation === 'row') {
			transaction = database.transaction(args.store);
			const request = transaction.objectStore(args.store).get(args.key);
			result = () => request.result;
		} else {
			throw new Error(`Unknown search data operation: ${operation}`);
		}
		transaction.oncomplete = () => resolve(result());
		transaction.onabort = () => reject(transaction.error);
	});
}
