globalThis.prefixScore = (queryTerm, candidate) => {
	const left = Array.from(queryTerm), right = Array.from(candidate);
	if (left.length < 4 || !/^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(queryTerm) ||
		!/^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+)*$/u.test(candidate) || candidate === queryTerm) return 0;
	let shared = 0;
	while (shared < left.length && shared < right.length && left[shared] === right[shared]) shared++;
	const score = shared / Math.max(left.length, right.length);
	return score >= 0.5 ? score : 0;
};
