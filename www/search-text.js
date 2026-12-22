(() => {
	// Match whole words while keeping offsets in the original document.
	function normalize(text) {
		return text.normalize('NFD').toLowerCase().replace(/ς/g, 'σ')
			.replace(/([\p{Script=Greek}\p{Script=Latin}])\p{M}+/gu, '$1')
			.replace(/\s+/gu, ' ');
	}

	function* scan(text, query, threshold = 1) {
		if (!query) return [];
		const terms = [];
		const words = [];
		const count = query.match(/[\p{L}\p{M}\p{N}]+/gu)?.length || 0;
		if (!count) return terms;
		const fuzzy = threshold < 1 && query.length <= 128 && /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(query);
		const queryTrigrams = fuzzy && searchSimilarity.trigrams(query);
		let index = 0;
		for (const match of text.matchAll(/[\p{L}\p{M}\p{N}]+/gu)) {
			words.push(match);
			if (words.length % (fuzzy ? 256 : 2048) === 0) yield;
			if (words.length > count) check(match);
		}
		if (words.length >= count) check(null);
		return terms;

		function check(next) {
			const word = words[index++];
			const last = words[index + count - 2];
			const start = word.index;
			const end = last.index + last[0].length;
			const term = text.slice(start, end);
			const candidate = normalize(term);
			let match = 'exact';
			if (candidate !== query) {
				if (!fuzzy || candidate.length > 256 || /\p{N}/u.test(candidate)) return;
				if (prefixScore(query, candidate) >= threshold) match = 'prefix';
				else if (searchSimilarity.damerauScore(query, candidate) >= threshold) match = 'damerau';
				else if (searchSimilarity.trigramScore(query, candidate, queryTrigrams, searchSimilarity.trigrams(candidate)) >= threshold) match = 'trigram';
				else return;
			}
			terms.push({
				id: `${start}:${end}`, term, match, start, end,
				before: index > 1 ? text.slice(words[index - 2].index, start) : '',
				after: next ? text.slice(end, next.index + next[0].length) : ''
			});
		}
	}

	function matches(text, query, threshold) {
		const matches = scan(text, query, threshold);
		let step;
		do { step = matches.next(); } while (!step.done);
		return step.value;
	}

	globalThis.searchText = { databaseName: 'ceres-pdf-search', databaseVersion: 16, normalize, matches, scan };
})();
