// Render in a separate document so WebODF styles never affect the application.
window.prepareOdtDocument = async function (buffer, assertCurrent, signal, onProgress) {
	const frame = document.createElement('iframe');
	frame.className = 'word-pagination-frame';
	frame.setAttribute('aria-hidden', 'true');
	const url = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.oasis.opendocument.text' }));
	let abort;
	try {
		await new Promise((resolve, reject) => {
			abort = () => reject(signal.reason);
			signal.addEventListener('abort', abort, { once: true });
			frame.onload = resolve;
			frame.onerror = () => reject(new Error('Could not load the ODT renderer.'));
			frame.src = new URL('odt-render.html', document.baseURI).href;
			document.body.append(frame);
			if (signal.aborted) abort();
		});
		signal.removeEventListener('abort', abort);
		assertCurrent();
		const view = frame.contentWindow;
		const layout = frame.contentDocument;
		const canvas = new view.odf.OdfCanvas(layout.getElementById('odt-render'));
		onProgress?.('Rendering ODT…');
		await new Promise((resolve, reject) => {
			abort = () => reject(signal.reason);
			signal.addEventListener('abort', abort, { once: true });
			view.addEventListener('error', event => reject(new Error(event.message)));
			canvas.addListener('statereadychange', resolve);
			new view.odf.OdfContainer(url, container => {
				if (container.state === view.odf.OdfContainer.INVALID) reject(new Error('WebODF could not read this ODT document.'));
				else if (container.state === view.odf.OdfContainer.DONE) canvas.setOdfContainer(container);
			});
		});
		await layout.fonts.ready;
		assertCurrent();
		const office = 'urn:oasis:names:tc:opendocument:xmlns:office:1.0';
		const source = layout.getElementsByTagNameNS(office, 'text')[0];
		if (!source) throw new Error('The file does not contain an ODT text document.');
		const textStyle = view.getComputedStyle(source);
		const content = document.createElement('div');
		const images = new Map();
		const styles = document.createElement('div');
		for (const sheet of layout.styleSheets) {
			const css = document.createElement('style');
			for (const rule of sheet.cssRules) css.textContent += rule.cssText + '\n';
			styles.append(css);
		}
		const styleNamespace = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';
		const fo = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';
		const root = canvas.odfContainer().rootElement;
		const master = root.getElementsByTagNameNS(styleNamespace, 'master-page')[0];
		const layoutName = master?.getAttributeNS(styleNamespace, 'page-layout-name');
		const pageLayout = Array.from(root.getElementsByTagNameNS(styleNamespace, 'page-layout')).find(node => node.getAttributeNS(styleNamespace, 'name') === layoutName);
		const pageProperties = pageLayout?.getElementsByTagNameNS(styleNamespace, 'page-layout-properties')[0];
		if (!pageProperties) throw new Error('The ODT page layout is unavailable.');
		const measurement = layout.createElement('div');
		measurement.style.boxSizing = 'border-box';
		measurement.style.width = pageProperties.getAttributeNS(fo, 'page-width');
		measurement.style.height = pageProperties.getAttributeNS(fo, 'page-height');
		measurement.style.padding = pageProperties.getAttributeNS(fo, 'margin');
		for (const side of ['top', 'right', 'bottom', 'left']) {
			const margin = pageProperties.getAttributeNS(fo, `margin-${side}`);
			if (margin) measurement.style.setProperty(`padding-${side}`, margin);
		}
		layout.body.append(measurement);
		const measured = view.getComputedStyle(measurement);
		const padding = [measured.paddingTop, measured.paddingRight, measured.paddingBottom, measured.paddingLeft];
		const width = measurement.clientWidth;
		const height = measurement.clientHeight;
		if (!(width > 0) || !(height > 0)) throw new Error('The ODT page size is unavailable.');
		for (const child of Array.from(source.children)) {
			const computed = view.getComputedStyle(child);
			if (computed.display === 'none') continue;
			if (['page', 'always'].includes(computed.breakBefore) && content.lastElementChild && !content.lastElementChild.classList.contains('word-page-break')) {
				const boundary = document.createElement('br');
				boundary.className = 'word-page-break';
				content.append(boundary);
			}
			const block = document.createElement('div');
			// Keep inherited typography, but leave page margins on the outer sheet only.
			for (const property of ['font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'color', 'direction', 'white-space', 'text-align']) {
				block.style.setProperty(property, textStyle.getPropertyValue(property));
			}
			block.dataset.pageWidth = `${width}px`;
			block.dataset.pageHeight = `${height}px`;
			block.dataset.pagePadding = padding.join(' ');
			const clone = child.cloneNode(true);
			const originalElements = Array.from(child.querySelectorAll('*'));
			const clonedElements = Array.from(clone.querySelectorAll('*'));
			for (let index = 0; index < originalElements.length; index++) {
				if (view.getComputedStyle(originalElements[index]).display === 'none') clonedElements[index].setAttribute('data-word-hidden', 'true');
			}
			block.append(clone);
			content.append(block);
			const originalImages = child.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', 'image');
			const clonedImages = clone.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:drawing:1.0', 'image');
			for (let index = originalImages.length - 1; index >= 0; index--) {
				if (clonedImages[index].closest('[data-word-hidden]')) continue;
				const background = view.getComputedStyle(originalImages[index]).backgroundImage;
				const match = /^url\(["']?(.*?)["']?\)$/.exec(background);
				if (!match) throw new Error('An ODT image could not be rendered.');
				const blob = await (await fetch(match[1], { signal })).blob();
				const id = String(images.size + 1);
				images.set(id, { bytes: await blob.arrayBuffer(), mimeType: blob.type });
				const image = document.createElement('img');
				image.dataset.wordImage = id;
				const bounds = originalImages[index].getBoundingClientRect();
				image.style.width = `${bounds.width}px`;
				image.style.height = `${bounds.height}px`;
				image.style.objectFit = 'contain';
				clonedImages[index].replaceWith(image);
			}
			for (const hidden of clone.querySelectorAll('[data-word-hidden]')) hidden.remove();
			if (['page', 'always'].includes(computed.breakAfter)) {
				const boundary = document.createElement('br');
				boundary.className = 'word-page-break';
				content.append(boundary);
			}
		}
		if (content.lastElementChild?.classList.contains('word-page-break')) content.lastElementChild.remove();
		const metadata = canvas.odfContainer().rootElement.meta;
		const properties = metadata ? Array.from(metadata.children, node => [node.localName, node.textContent]) : [];
		assertCurrent();
		return { content, images, styles, properties };
	} finally {
		signal.removeEventListener('abort', abort);
		frame.remove();
		URL.revokeObjectURL(url);
	}
};
