(() => {
	const charsets = { 0: 1252, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
	const encodings = { 65001: 'utf-8', 932: 'shift_jis', 949: 'euc-kr', 936: 'gbk', 950: 'big5', 874: 'windows-874', 10000: 'macintosh' };
	const destinations = new Set(['colortbl', 'stylesheet', 'info', 'pict', 'object', 'objdata', 'filetbl', 'listtable', 'listoverridetable', 'revtbl', 'rsidtbl', 'generator', 'fldinst', 'datastore', 'themedata', 'colorschememapping', 'xmlnstbl']);

	function parse(buffer) {
		const bytes = new Uint8Array(buffer);
		let source = '';
		for (let offset = 0; offset < bytes.length; offset += 8192) source += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
		if (!source.startsWith('{\\rtf')) throw new Error('Invalid RTF header.');
		const fonts = new Map();
		const decoders = new Map();
		const stack = [];
		const output = [];
		let state = { codepage: 1252, font: null, fontTable: false, skip: false, uc: 1, uprChildren: null, unicodeBranch: false, ignorable: false };
		let pending = [];
		let fallback = 0;
		let defaultFont = null;

		function currentCodepage() {
			const font = fonts.get(state.font ?? defaultFont);
			const codepage = font?.codepage ?? (font?.charset === undefined || font.charset === 0 || font.charset === 1
				? state.codepage : charsets[font.charset]);
			if (codepage === undefined) throw new Error(`Unsupported RTF font charset: ${font.charset}`);
			return codepage;
		}

		function flush() {
			if (!pending.length) return;
			const codepage = currentCodepage();
			if (!decoders.has(codepage)) {
				const label = encodings[codepage] || `windows-${codepage}`;
				try { decoders.set(codepage, new TextDecoder(label, { fatal: true })); }
				catch { throw new Error(`Unsupported RTF code page: ${codepage}`); }
			}
			output.push(decoders.get(codepage).decode(new Uint8Array(pending)));
			pending = [];
		}

		for (let index = 0; index < source.length;) {
			const character = source[index++];
			if (character === '{') {
				flush();
				fallback = 0;
				const branch = state.uprChildren === null ? null : ++state.uprChildren;
				stack.push({ ...state });
				state = { ...state, uprChildren: null, unicodeBranch: branch === 2, ignorable: false, skip: state.skip || branch === 1 };
				continue;
			}
			if (character === '}') {
				flush();
				fallback = 0;
				if (!stack.length) throw new Error('Unbalanced RTF group.');
				state = stack.pop();
				continue;
			}
			if (character === '\r' || character === '\n') continue;
			if (character !== '\\') {
				const byte = character.charCodeAt(0);
				// A raw DBCS trail byte may look like an RTF brace or backslash.
				const codepage = !state.skip || fallback > 0 ? currentCodepage() : null;
				const lead = codepage === 932 ? byte >= 0x81 && byte <= 0x9f || byte >= 0xe0 && byte <= 0xfc
					: [936, 949, 950].includes(codepage) && byte >= 0x81 && byte <= 0xfe;
				if (lead) {
					if (index >= source.length) throw new Error('Incomplete RTF multibyte character.');
					const trail = source.charCodeAt(index++);
					if (fallback > 0) fallback = Math.max(0, fallback - 2);
					else if (!state.skip) pending.push(byte, trail);
					continue;
				}
				if (fallback > 0) fallback--;
				else if (!state.skip) pending.push(character.charCodeAt(0));
				continue;
			}
			const symbol = source[index];
			if (symbol === "'") {
				const hex = source.slice(index + 1, index + 3);
				if (!/^[\da-f]{2}$/i.test(hex)) throw new Error('Invalid RTF hexadecimal character.');
				index += 3;
				if (fallback > 0) fallback--;
				else if (!state.skip) pending.push(parseInt(hex, 16));
				continue;
			}
			if (!/[a-z]/i.test(symbol || '')) {
				index++;
				if (fallback > 0) fallback--;
				else if (symbol === '*') { flush(); state.ignorable = true; }
				else if (!state.skip && ['\\', '{', '}'].includes(symbol)) pending.push(symbol.charCodeAt(0));
				else if (!state.skip && ['~', '-', '_'].includes(symbol)) { flush(); output.push(symbol === '~' ? ' ' : '-'); }
				continue;
			}
			flush();
			const control = /^([a-z]+)(-?\d+)? ?/i.exec(source.slice(index));
			index += control[0].length;
			const word = control[1];
			const value = control[2] === undefined ? null : Number(control[2]);
			if (word === 'bin') {
				if (!Number.isSafeInteger(value) || value < 0 || index + value > source.length) throw new Error('Invalid RTF binary length.');
				index += value;
				if (fallback > 0) fallback--;
				continue;
			}
			if (fallback > 0) { fallback--; continue; }
			if (state.ignorable) {
				if (!(word === 'ud' && state.unicodeBranch)) state.skip = true;
				state.ignorable = false;
			}
			if (word === 'upr') { state.uprChildren = 0; continue; }
			if (word === 'ud') continue;
			if (word === 'fonttbl') { state.fontTable = true; state.skip = true; }
			else if (destinations.has(word)) state.skip = true;
			else if (word === 'ansicpg' && value !== null) state.codepage = value;
			else if (word === 'ansi') state.codepage = 1252;
			else if (word === 'mac') state.codepage = 10000;
			else if (word === 'pc') state.codepage = 437;
			else if (word === 'pca') state.codepage = 850;
			else if (word === 'deff') defaultFont = value;
			else if (word === 'f') {
				state.font = value;
				if (state.fontTable && !fonts.has(value)) fonts.set(value, {});
			} else if (state.fontTable && word === 'fcharset' && fonts.has(state.font)) fonts.get(state.font).charset = value;
			else if (state.fontTable && word === 'cpg' && fonts.has(state.font)) fonts.get(state.font).codepage = value;
			else if (word === 'plain') state.font = defaultFont;
			else if (word === 'uc' && value !== null) state.uc = Math.max(0, value);
			else if (word === 'u' && value !== null) {
				if (value < -32768 || value > 65535) throw new Error('Invalid RTF Unicode character.');
				if (!state.skip) output.push(String.fromCharCode(value & 0xffff));
				fallback = state.uc;
			} else if (!state.skip && ['par', 'line', 'tab', 'cell', 'row', 'page', 'sect'].includes(word)) output.push('\n');
			else if (!state.skip && ['emdash', 'endash', 'bullet', 'lquote', 'rquote', 'ldblquote', 'rdblquote'].includes(word)) output.push(' ');
		}
		flush();
		if (stack.length) throw new Error('Incomplete RTF document.');
		return output.join('');
	}

	window.rtfParser = { parse };
})();
