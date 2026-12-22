// The sidebar and viewer use these same HTML pages.
window.paginateWordDocument = async function (buffer, isDocx, assertCurrent, signal, onProgress) {
	const isOdt = isDocx === 'odt';
	isDocx = isDocx === true;
	onProgress?.('Reading document…');
	const content = document.createElement('div');
	const images = new Map();
	let properties = [];
	let imageId = 0;
	const documentStyles = document.createElement('div');
	if (isOdt) {
		const prepared = await window.prepareOdtDocument(buffer, assertCurrent, signal, onProgress);
		content.append(...prepared.content.childNodes);
		documentStyles.append(...prepared.styles.childNodes);
		for (const [id, image] of prepared.images) images.set(id, image);
		properties = prepared.properties;
	} else if (isDocx) {
		console.log(`[WordPagination] render-start | bytes=${buffer.byteLength}`);
		const rendered = document.createElement('div');
		const className = 'worddoc-' + crypto.randomUUID();
		await window.docx.renderAsync(buffer, rendered, documentStyles, {
			className, inWrapper: false, ignoreWidth: false, ignoreHeight: false,
			ignoreFonts: false, breakPages: true, ignoreLastRenderedPageBreak: false,
			useBase64URL: true, renderAltChunks: false
		});
		assertCurrent();
		console.log(`[WordPagination] render-complete | sections=${rendered.querySelectorAll('section').length}`);
		onProgress?.('Preparing document images…');
		for (const section of rendered.querySelectorAll('section')) {
			if (content.hasChildNodes()) {
				const pageBreak = document.createElement('br');
				pageBreak.className = 'word-page-break';
				content.append(pageBreak);
			}
			const blocks = [];
			for (const child of Array.from(section.children)) {
				if (child.tagName === 'ARTICLE') blocks.push(...child.childNodes);
				else blocks.push(child);
			}
			for (const block of blocks) {
				const body = document.createElement('div');
				body.className = section.className;
				body.dataset.pageWidth = section.style.width;
				body.dataset.pageHeight = section.style.minHeight;
				body.dataset.pagePadding = section.style.padding;
				body.append(block);
				content.append(body);
			}
		}
		for (const link of content.querySelectorAll('a[href]')) link.removeAttribute('href');
		for (const image of content.querySelectorAll('img')) {
			const blob = await (await fetch(image.src, { signal })).blob();
			const id = String(++imageId);
			images.set(id, { bytes: await blob.arrayBuffer(), mimeType: blob.type });
			image.dataset.wordImage = id;
		}
	} else {
		const documentModel = window.docToText.sections(buffer);
		if (!documentModel) throw new Error('Could not read this DOC file. Word 6/95, encrypted files, and damaged documents are not supported.');
		properties = Object.entries(documentModel.model.props || {});
		const placed = new Set();
		let table;
		let row;
		for (const paragraph of documentModel.model.body) {
			let block;
			if (paragraph.kind === 'p') {
				table = row = null;
				if (paragraph.pp?.pageBreak) {
					const pageBreak = document.createElement('br');
					pageBreak.className = 'word-page-break';
					content.append(pageBreak);
				}
				block = document.createElement('p');
				content.append(block);
			} else {
				if (!table) {
					table = document.createElement('table');
					content.append(table);
				}
				if (!row) row = table.insertRow();
				block = row.insertCell();
				if (paragraph.kind === 'rowEnd') row = null;
			}
			if (paragraph.list?.marker) block.append(paragraph.list.marker + ' ');
			block.style.textAlign = ['left', 'center', 'right', 'justify'][paragraph.align] || 'left';
			const properties = paragraph.pp;
			if (properties?.shd != null) {
				const color = properties.shd;
				block.style.backgroundColor = `rgb(${color & 255}, ${(color >> 8) & 255}, ${(color >> 16) & 255})`;
			}
			for (const [side, border] of Object.entries(properties?.borders || {})) {
				if (!['top', 'right', 'bottom', 'left'].includes(side)) continue;
				const color = border.color;
				block.style.setProperty(`border-${side}-width`, `${border.width}pt`);
				block.style.setProperty(`border-${side}-style`, border.type === 3 ? 'double' : 'solid');
				if (color != null) block.style.setProperty(`border-${side}-color`, `rgb(${color & 255}, ${(color >> 8) & 255}, ${(color >> 16) & 255})`);
			}
			for (const run of paragraph.runs) {
				if (run.text) {
					const span = document.createElement('span');
					span.textContent = run.text;
					if (run.b) span.style.fontWeight = 'bold';
					if (run.i) span.style.fontStyle = 'italic';
					if (run.u) span.style.textDecoration = 'underline';
					if (run.strike || run.dstrike) span.style.textDecorationLine = run.u ? 'underline line-through' : 'line-through';
					if (run.font) span.style.fontFamily = run.font;
					for (const [property, color] of [['color', run.color], ['background-color', run.highlight]]) {
						if (color != null) span.style.setProperty(property, `rgb(${color & 255}, ${(color >> 8) & 255}, ${(color >> 16) & 255})`);
					}
					if (run.va) span.style.verticalAlign = run.va;
					if (run.smallCaps) span.style.fontVariant = 'small-caps';
					if (run.caps) span.style.textTransform = 'uppercase';
					if (run.size > 0) span.style.fontSize = `${Math.min(run.size, 72)}pt`;
					block.append(span);
				}
				if (run.image) {
					const image = document.createElement('img');
					const id = String(++imageId);
					image.dataset.wordImage = id;
					images.set(id, { bytes: run.image.bytes, mimeType: run.image.mime });
					placed.add(run.image);
					block.append(image);
				}
			}
			if (!block.hasChildNodes()) block.append(document.createElement('br'));
			if (paragraph.pageBreakAfter) {
				const pageBreak = document.createElement('br');
				pageBreak.className = 'word-page-break';
				content.append(pageBreak);
			}
		}
		// Preserve the other stories as supplementary content in their stored order.
		for (const story of ['footnotes', 'headers', 'annotations', 'endnotes', 'textboxes', 'headerTextboxes']) {
			if (!documentModel[story]) continue;
			const paragraph = document.createElement('p');
			paragraph.textContent = documentModel[story];
			content.append(paragraph);
		}
		for (const image of documentModel.images) {
			if (placed.has(image)) continue;
			const element = document.createElement('img');
			const id = String(++imageId);
			element.dataset.wordImage = id;
			images.set(id, { bytes: image.bytes, mimeType: image.mime });
			content.append(element);
		}
	}
	assertCurrent();

	// Measure in an isolated document so sidebar width, zoom and UI styles cannot
	// change the page boundaries. The page dimensions live in the shared stylesheet.
	const frame = document.createElement('iframe');
	frame.className = 'word-pagination-frame';
	frame.setAttribute('aria-hidden', 'true');
	frame.tabIndex = -1;
	const urls = [];
	try {
		await new Promise((resolve, reject) => {
			const abort = () => reject(signal.reason);
			signal.addEventListener('abort', abort, { once: true });
			frame.onload = () => {
				signal.removeEventListener('abort', abort);
				resolve();
			};
			const stylesheet = new URL('view-3.css', document.baseURI).href;
			frame.srcdoc = `<!doctype html><html><head><link rel="stylesheet" href="${stylesheet}"></head><body class="word-pagination-body"></body></html>`;
			document.body.append(frame);
			if (signal.aborted) abort();
		});
		assertCurrent();
		const layout = frame.contentDocument;
		onProgress?.('Preparing images and fonts…');
		console.log(`[WordPagination] layout-ready | images=${images.size}`);
		layout.head.append(...Array.from(documentStyles.children, style => style.cloneNode(true)));
		const staging = layout.createElement('div');
		staging.className = 'word-document-page';
		staging.append(content);
		layout.body.append(staging);
		await Promise.all(Array.from(content.querySelectorAll('img[data-word-image]'), async element => {
			const image = images.get(element.dataset.wordImage);
			const url = URL.createObjectURL(new Blob([image.bytes], { type: image.mimeType }));
			urls.push(url);
			element.src = url;
			try {
				await element.decode();
				if (!isOdt) {
					const scale = Math.min(1, 624 / element.naturalWidth, 800 / element.naturalHeight);
					element.width = Math.max(1, Math.round(element.naturalWidth * scale));
					element.height = Math.max(1, Math.round(element.naturalHeight * scale));
				}
			} catch (error) {
				throw new Error(`Could not render Word image ${element.dataset.wordImage}: ${error.message}`);
			}
		}));
		await layout.fonts.ready;
		console.log('[WordPagination] fonts-ready');
		assertCurrent();

		// Split at explicit breaks first, including breaks inside paragraphs/tables.
		const sections = [];
		const sectionRange = layout.createRange();
		sectionRange.setStart(content, 0);
		for (const pageBreak of content.querySelectorAll('.word-page-break')) {
			sectionRange.setEndBefore(pageBreak);
			sections.push(sectionRange.cloneContents());
			sectionRange.setStartAfter(pageBreak);
		}
		sectionRange.setEnd(content, content.childNodes.length);
		sections.push(sectionRange.cloneContents());
		staging.remove();

		const pages = [];
		onProgress?.('Preparing pages… 0 ready');
		const page = layout.createElement('section');
		page.className = 'word-document-page';
		layout.body.append(page);
		for (const section of sections) {
			if (isDocx || isOdt) {
				const geometry = section.querySelector('[data-page-width]');
				if (geometry) {
					const measurement = layout.createElement('div');
					measurement.style.cssText = `box-sizing:border-box;width:${geometry.dataset.pageWidth};height:${geometry.dataset.pageHeight};padding:${geometry.dataset.pagePadding}`;
					layout.body.append(measurement);
					const style = layout.defaultView.getComputedStyle(measurement);
					page.style.width = `${measurement.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)}px`;
					page.style.height = `${measurement.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)}px`;
					page.dataset.pagePadding = style.padding;
					measurement.remove();
				}
			}
			const pageHeight = Number.parseFloat(layout.defaultView.getComputedStyle(page).height);
			if (!(pageHeight > 0) || !(parseFloat(layout.defaultView.getComputedStyle(page).width) > 0)) {
				throw new Error('The document page dimensions leave no space for content.');
			}
			const blankSection = !section.hasChildNodes();
			for (let node of Array.from(section.childNodes)) {
				while (node) {
					assertCurrent();
					page.append(node);
					if (page.scrollHeight <= pageHeight + 1) break;
					node.remove();
					if (page.hasChildNodes()) {
						pages.push(page.cloneNode(true));
						onProgress?.(`Preparing pages… ${pages.length} ready`);
						await new Promise(resolve => setTimeout(resolve, 0));
						page.replaceChildren();
						continue;
					}

					// A paragraph or table taller than a page is divided at DOM
					// boundaries. Ranges retain inline formatting and table structure.
					const holder = layout.createElement('div');
					holder.append(node);
					const points = [];
					const walker = layout.createTreeWalker(holder, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
					for (let child = walker.nextNode(); child; child = walker.nextNode()) {
						if (child.nodeType === Node.TEXT_NODE) {
							let offset = 0;
							for (const character of child.textContent) {
								offset += character.length;
								points.push({ node: child, offset });
							}
						} else if (['IMG', 'BR'].includes(child.nodeName)) {
							points.push({ node: child.parentNode, offset: Array.prototype.indexOf.call(child.parentNode.childNodes, child) + 1 });
						}
					}
					const range = layout.createRange();
					range.setStart(holder, 0);
					let low = 0;
					let high = points.length;
					while (low < high) {
						const middle = Math.ceil((low + high) / 2);
						range.setEnd(points[middle - 1].node, points[middle - 1].offset);
						page.replaceChildren(range.cloneContents());
						if (page.scrollHeight <= pageHeight + 1) low = middle;
						else high = middle - 1;
					}
					if (!low) throw new Error('A Word document element cannot fit on a page.');
					range.setEnd(points[low - 1].node, points[low - 1].offset);
					page.replaceChildren(range.cloneContents());
					pages.push(page.cloneNode(true));
					onProgress?.(`Preparing pages… ${pages.length} ready`);
					range.setStart(points[low - 1].node, points[low - 1].offset);
					range.setEnd(holder, holder.childNodes.length);
					const remainder = range.cloneContents();
					node = null;
					if (remainder.textContent || remainder.querySelector('img, br')) {
						node = layout.createElement('div');
						node.append(remainder);
					}
					page.replaceChildren();
					await new Promise(resolve => setTimeout(resolve, 0));
				}
			}
			if (page.hasChildNodes() || blankSection) pages.push(page.cloneNode(true));
			onProgress?.(`Preparing pages… ${pages.length} ready`);
			page.replaceChildren();
			console.log(`[WordPagination] section-complete | pages=${pages.length}`);
			await new Promise(resolve => setTimeout(resolve, 0));
		}
		assertCurrent();
		for (const result of pages) {
			if (isDocx || isOdt) result.prepend(...Array.from(documentStyles.children, style => style.cloneNode(true)));
			for (const image of result.querySelectorAll('img')) image.removeAttribute('src');
		}
		return { pages, images, properties };
	} finally {
		frame.remove();
		for (const url of urls) URL.revokeObjectURL(url);
	}
};
