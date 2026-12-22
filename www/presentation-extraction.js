// Slide boundaries come from the document, not from text length or HTML layout.
window.extractPresentationDocument = async (buffer, format, checkCurrent) => {
	const pages = [];
	if (format !== 'odp') {
		const { parse, slideText } = await import('./web-ppt.bundle.mjs');
		checkCurrent();
		const presentation = await parse(buffer);
		try {
			for (const slide of presentation.slides) {
				checkCurrent();
				// Keep hidden slides in their original positions; omit speaker notes.
				pages.push({ text: window.textCleaner.clean(slideText({ ...slide, notes: undefined })), images: [] });
				await new Promise(resolve => setTimeout(resolve, 0));
			}
		} finally {
			presentation.dispose?.();
		}
	} else {
		const zip = await JSZip.loadAsync(buffer);
		checkCurrent();
		const content = zip.file('content.xml');
		if (!content) throw new Error('ODP content.xml is missing.');
		const xml = new DOMParser().parseFromString(await content.async('string'), 'application/xml');
		if (xml.getElementsByTagName('parsererror').length) throw new Error('Invalid ODP content.xml.');
		const officeNS = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
		const drawNS = 'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0';
		const textNS = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
		const presentationNS = 'urn:oasis:names:tc:opendocument:xmlns:presentation:1.0';
		const presentation = xml.getElementsByTagNameNS(officeNS, 'presentation')[0];
		if (!presentation) throw new Error('ODP presentation is missing.');
		for (const slide of presentation.children) {
			if (slide.namespaceURI !== drawNS || slide.localName !== 'page') continue;
			checkCurrent();
			const paragraphs = [];
			const walker = xml.createTreeWalker(slide, NodeFilter.SHOW_ELEMENT, {
				acceptNode(node) {
					if (node.namespaceURI === presentationNS && node.localName === 'notes') return NodeFilter.FILTER_REJECT;
					return node.namespaceURI === textNS && ['p', 'h'].includes(node.localName)
						? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
				}
			});
			let paragraph;
			while ((paragraph = walker.nextNode())) {
				const copy = paragraph.cloneNode(true);
				for (const space of Array.from(copy.getElementsByTagNameNS(textNS, 's'))) {
					space.replaceWith(xml.createTextNode(' '.repeat(Number(space.getAttributeNS(textNS, 'c') || 1))));
				}
				for (const tab of Array.from(copy.getElementsByTagNameNS(textNS, 'tab'))) tab.replaceWith(xml.createTextNode('\t'));
				for (const line of Array.from(copy.getElementsByTagNameNS(textNS, 'line-break'))) line.replaceWith(xml.createTextNode('\n'));
				paragraphs.push(copy.textContent);
			}
			pages.push({ text: window.textCleaner.clean(paragraphs.join('\n')), images: [] });
			await new Promise(resolve => setTimeout(resolve, 0));
		}
	}
	checkCurrent();
	if (!pages.length) throw new Error('The presentation contains no slides.');
	return pages;
};
