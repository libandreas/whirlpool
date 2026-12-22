(() => {
	function decode(bytes) {
		const view = new Uint8Array(bytes);
		const encoding = view[0] === 0xff && view[1] === 0xfe ? 'utf-16le'
			: view[0] === 0xfe && view[1] === 0xff ? 'utf-16be' : 'utf-8';
		const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
		if (/[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/u.test(text)) {
			throw new Error('Binary content cannot be indexed as text.');
		}
		return text;
	}

	function clean(text) {
		// Structured data contributes values, not property names or programming syntax.
		try {
			const value = JSON.parse(text);
			const pending = [value];
			const values = [];
			while (pending.length) {
				const item = pending.pop();
				if (item && typeof item === 'object') pending.push(...Object.values(item).reverse());
				else if (typeof item === 'string' || typeof item === 'number') values.push(String(item));
			}
			text = values.join(' ');
		} catch {
			// Ordinary text, CSV and Markdown do not need JSON decoding.
		}
		// Use the same cleanup as PDFs and OCR.
		return window.textCleaner.clean(text);
	}

	function validate(bytes) {
		try { decode(bytes); return; }
		catch (error) {
			const view = new Uint8Array(bytes);
			// Legacy Windows text may contain bytes that are invalid UTF-8.
			// Admission is separate from choosing a language or decoding its text.
			if (!view.some(byte => byte >= 0x80) || view.some(byte => byte < 32 && ![9, 10, 11, 12, 13].includes(byte)) || view.includes(127)) throw error;
		}
	}

	function isSupportedFilesWhirlpool(file, bytes) {
		const extension = file.name.split('.').pop().toLowerCase();
		const types = {
			pdf: 'application/pdf', rtf: 'application/rtf',
			doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			odt: 'application/vnd.oasis.opendocument.text',
			ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
			odp: 'application/vnd.oasis.opendocument.presentation',
			xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg',
			gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', avif: 'image/avif',
			svg: 'image/svg+xml', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff',
			heic: 'image/heic', heif: 'image/heif', jxl: 'image/jxl',
			raw: 'image/x-raw', jp2: 'image/jp2', jpx: 'image/jpx', j2k: 'image/jp2', j2c: 'image/jp2',
			fpx: 'image/vnd.fpx', pcd: 'image/x-photo-cd', cr2: 'image/x-canon-cr2',
			nef: 'image/x-nikon-nef', arw: 'image/x-sony-arw', dng: 'image/x-adobe-dng',
			raf: 'image/x-fuji-raf', rw2: 'image/x-panasonic-rw2', orf: 'image/x-olympus-orf',
			pef: 'image/x-pentax-pef', srw: 'image/x-samsung-srw'
		};
		if (Object.hasOwn(types, extension)) return types[extension];
		validate(bytes);
		return 'text/plain';
	}

	window.textFile = { decode, clean, validate, isSupportedFilesWhirlpool };
})();
