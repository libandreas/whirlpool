// Shared plain-text cleanup for text files, PDF text and OCR results.
(() => {
	function clean(text) {
		// Remove wrapped Base64 blocks before line endings and markup are flattened.
		text = text.replace(/^[\t ]*[A-Za-z0-9+/]{40,}={0,2}[\t ]*(?:\r?\n[\t ]*[A-Za-z0-9+/]{4,}={0,2}[\t ]*)*/gm, block => {
			const encoded = block.replace(/\s/g, '');
			return encoded.length % 4 === 0 && (encoded.length >= 128 || /=$/.test(encoded)) &&
				/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) ? ' ' : block;
		});
		text = text.replace(/(^|[^A-Za-z0-9+/])([A-Za-z0-9+/]{128,}={0,2})(?![A-Za-z0-9+/=])/g,
			(match, prefix, encoded) => encoded.length % 4 === 0 ? `${prefix} ` : match);
		if (/<\/?[a-z][^>]*>|<!--|<!doctype/i.test(text)) {
			const ignored = new Set(['head', 'script', 'style', 'template']);
			const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
			const stack = [];
			const parts = [];
			let skipped = 0;
			let offset = 0;
			while (offset < text.length) {
				if (text.startsWith('<!--', offset)) {
					const end = text.indexOf('-->', offset + 4);
					offset = end < 0 ? text.length : end + 3;
					parts.push(' ');
					continue;
				}
				if (text[offset] !== '<' || !/^<\/?[a-z]|^<!|^<\?/i.test(text.slice(offset, offset + 3))) {
					const next = text.indexOf('<', offset + 1);
					const end = next < 0 ? text.length : next;
					if (!skipped) parts.push(text.slice(offset, end));
					offset = end;
					continue;
				}
				let end = offset + 1;
				let quote = '';
				for (; end < text.length; end++) {
					const character = text[end];
					if (quote) { if (character === quote) quote = ''; }
					else if (character === '"' || character === "'") quote = character;
					else if (character === '>') break;
				}
				const tag = text.slice(offset + 1, end);
				const match = /^\s*(\/?)\s*([a-z][\w:-]*)/i.exec(tag);
				offset = Math.min(end + 1, text.length);
				parts.push(' ');
				if (!match) continue;
				const name = match[2].toLowerCase();
				if (!match[1] && !skipped && !ignored.has(name)) {
					const attributes = tag.slice(match[0].length);
					const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
					for (const attribute of attributes.matchAll(attributePattern)) {
						if (!/^(?:alt|title|aria-label|aria-description|aria-placeholder|aria-roledescription|aria-valuetext)$/i.test(attribute[1])) continue;
						const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? '';
						if (value) parts.push(value, ' ');
					}
				}
				if (match[1]) {
					const index = stack.findLastIndex(entry => entry.name === name);
					if (index >= 0) {
						for (const entry of stack.splice(index)) if (entry.hidden) skipped--;
					}
				} else if (name === 'script' || name === 'style') {
					const closing = new RegExp(`</${name}\\s*>`, 'ig');
					closing.lastIndex = offset;
					const found = closing.exec(text);
					offset = found ? closing.lastIndex : text.length;
				} else if (!voidTags.has(name) && !/\/\s*$/.test(tag)) {
					const hidden = ignored.has(name);
					stack.push({ name, hidden });
					if (hidden) skipped++;
				}
			}
			text = parts.join('');
		}
		const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', euro: '€', pound: '£', yen: '¥', dollar: '$', cent: '¢', percnt: '%', ndash: ' ', mdash: ' ', hellip: ' ', laquo: ' ', raquo: ' ', lsquo: ' ', rsquo: ' ', ldquo: ' ', rdquo: ' ', copy: ' ', reg: ' ', trade: ' ' };
		text = text.replace(/&(#x[\da-f]+|#\d+|[a-z][a-z\d]+);/gi, (entity, name) => {
			if (name[0] !== '#') return entities[name] ?? ' ';
			const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
			return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : ' ';
		});
		text = text.replace(/^[\t ]*(?:`{3,}|~{3,})[^\r\n]*$/gm, ' ')
			.replace(/`+/g, ' ')
			.replace(/!?(?:\[([^\]\n]*)\])\([^\n)]*\)/g, '$1')
			.replace(/\[([^\]\n]+)\]\[[^\]\n]*\]/g, '$1')
			.replace(/^\s*\[[^\]]+\]:\s+\S+.*$/gm, ' ')
			.replace(/\\[nrt]/g, ' ');
		text = text.replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s<>"'`]+|\b(?:mailto|tel|sms|data|javascript|blob|urn):[^\s<>"'`]+|\bwww\.[^\s<>"'`]+|\/\/[^\s<>"'`]+/gi, ' ')
			.replace(/\b(?:https?|ftp|wss?):(?:\/\/)?/gi, ' ');
		text = text.replace(/(?<=\p{N})[.,](?=\p{N})/gu, '');
		return (text.match(/(?<![\p{L}\p{M}])(?:\p{L}\.[\t ]*)+\p{L}\.?(?![\p{L}\p{M}])|\p{N}+(?:[.,/:\-]\p{N}+)*|[\p{L}\p{M}]+|[\p{Sc}%]/gu) || []).join(' ');
	}

	globalThis.textCleaner = { clean };
})();
