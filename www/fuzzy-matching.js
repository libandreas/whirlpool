(() => {
	function trigrams(term) {
		const characters = Array.from(term);
		const result = new Set();
		for (let index = 0; index <= characters.length - 3; index++) result.add(characters.slice(index, index + 3).join(''));
		return result;
	}

	function damerauScore(queryTerm, candidate) {
		const left = Array.from(queryTerm), right = Array.from(candidate);
		if (!/^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(queryTerm) || !/^[\p{L}\p{M}\p{N}]+(?: [\p{L}\p{M}\p{N}]+)*$/u.test(candidate)) return 0;
		const length = Math.max(left.length, right.length);
		if (Math.abs(left.length - right.length) > length * 0.25) return 0;
		let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
		let beforePrevious;
		for (let i = 1; i <= left.length; i++) {
			const current = [i];
			for (let j = 1; j <= right.length; j++) {
				current[j] = Math.min(previous[j] + 1, current[j - 1] + 1,
					previous[j - 1] + (left[i - 1] === right[j - 1] ? 0 : 1));
				if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
					current[j] = Math.min(current[j], beforePrevious[j - 2] + 1);
				}
			}
			beforePrevious = previous;
			previous = current;
		}
		const score = 1 - previous[right.length] / length;
		return score >= 0.75 ? score : 0;
	}

	function trigramScore(queryTerm, candidate, queryTrigrams, candidateTrigrams) {
		const leftLength = Array.from(queryTerm).length, rightLength = Array.from(candidate).length;
		if (leftLength < 5 || !/^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(queryTerm) || !/^[\p{L}\p{M}\p{N}]+(?: [\p{L}\p{M}\p{N}]+)*$/u.test(candidate) ||
			Math.min(leftLength, rightLength) / Math.max(leftLength, rightLength) < 0.6) return 0;
		let shared = 0;
		for (const trigram of queryTrigrams) if (candidateTrigrams.has(trigram)) shared++;
		if (shared < 2) return 0;
		const score = shared / Math.sqrt(queryTrigrams.size * candidateTrigrams.size);
		return score >= (Math.min(leftLength, rightLength) <= 7 ? 0.57 : 0.49) ? score : 0;
	}

	globalThis.searchSimilarity = { trigrams, damerauScore, trigramScore };
})();
