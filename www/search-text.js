(() => {
	// Match whole words while keeping offsets in the original document.
	function normalize(text) {
		return text.normalize('NFD').toLowerCase().replace(/ς/g, 'σ')
			.replace(/([\p{Script=Greek}\p{Script=Latin}])\p{M}+/gu, '$1')
			.replace(/\s+/gu, ' ');
	}

	function exactMatches(text, query) {
		if (!query) return [];
		const terms = [];
		const words = Array.from(text.matchAll(/[\p{L}\p{M}\p{N}]+/gu));
		const count = query.match(/[\p{L}\p{M}\p{N}]+/gu)?.length || 0;
		if (!count) return terms;
		const first = query.match(/^[\p{L}\p{M}\p{N}]+/u)?.[0];
		for (let index = 0; index + count <= words.length; index++) {
			const word = words[index];
			if (normalize(word[0]) !== first) continue;
			const last = words[index + count - 1];
			const start = word.index;
			const end = last.index + last[0].length;
			const term = text.slice(start, end);
			if (normalize(term) !== query) continue;
			const next = words[index + count];
			terms.push({
				id: `${start}:${end}`, term, match: 'exact', start, end,
				before: index ? text.slice(words[index - 1].index, start) : '',
				after: next ? text.slice(end, next.index + next[0].length) : ''
			});
		}
		return terms;
	}

	globalThis.searchText = { databaseName: 'ceres-pdf-search', databaseVersion: 16, normalize, exactMatches };
})();
