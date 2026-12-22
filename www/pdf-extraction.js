// Extract embedded raster images with their PDF placement transform applied.
// Coordinates are used temporarily to place image markers, never stored as text layout.
window.extractPdfPage = async function (page, pdfJs, firstImageNumber, assertCurrent, signal) {
	const { OPS, Util, ImageKind } = pdfJs;
	const [content, operators] = await Promise.all([
		page.getTextContent(),
		page.getOperatorList({ annotationMode: pdfJs.AnnotationMode.DISABLE })
	]);
	assertCurrent();
	const viewport = page.getViewport({ scale: 1 });
	const images = [];
	const stack = [];
	let state = { matrix: [1, 0, 0, 1, 0, 0], fill: '#000000', alpha: 1 };

	async function encodeImage(canvas) {
		// Canvas returns PNG when the engine has no WebP encoder.
		const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/webp', 0.95));
		if (!blob?.size || !['image/webp', 'image/png'].includes(blob.type)) {
			throw new Error(`Could not encode image on page ${page.pageNumber}. Canvas ${canvas.width}x${canvas.height}, type=${blob?.type ?? 'null'}, bytes=${blob?.size ?? 0}`);
		}
		return blob;
	}

	async function extractImage(source, matrix, mask = false, crop = null) {
		assertCurrent();
		if (typeof source === 'string') {
			const objects = source.startsWith('g_') ? page.commonObjs : page.objs;
			source = await new Promise((resolve) => objects.get(source, resolve));
		} else if (mask && typeof source.data === 'string') {
			const objects = source.data.startsWith('g_') ? page.commonObjs : page.objs;
			source = await new Promise((resolve) => objects.get(source.data, resolve));
		}
		assertCurrent();
		if (!source || !source.width || !source.height) throw new Error(`Missing image data on page ${page.pageNumber}.`);
		const { width, height } = source;
		const drawable = source.bitmap || (
			source instanceof HTMLImageElement || source instanceof HTMLCanvasElement ||
			(typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) ||
			(typeof OffscreenCanvas !== 'undefined' && source instanceof OffscreenCanvas)
				? source : null
		);
		// PDF.js owns decoded images and may reuse them later in the page.
		const sourceCanvas = drawable && !mask ? null : document.createElement('canvas');
		const outputCanvas = document.createElement('canvas');
		try {
			if (sourceCanvas) {
				sourceCanvas.width = width;
				sourceCanvas.height = height;
			}
			const context = sourceCanvas?.getContext('2d');
			if (drawable && mask) {
				context.drawImage(drawable, 0, 0);
			} else if (source instanceof ImageData) {
				context.putImageData(source, 0, 0);
			} else if (!drawable) {
				const pixels = context.createImageData(width, height);
				const data = source.data;
				if (!data) throw new Error(`Missing image pixels on page ${page.pageNumber}.`);
				if (mask || source.kind === ImageKind.GRAYSCALE_1BPP) {
					const stride = Math.ceil(width / 8);
					for (let y = 0; y < height; y++) {
						for (let x = 0; x < width; x++) {
							const bit = (data[y * stride + (x >> 3)] >> (7 - (x & 7))) & 1;
							const offset = (y * width + x) * 4;
							pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = bit * 255;
							pixels.data[offset + 3] = mask ? (1 - bit) * 255 : 255;
						}
					}
				} else if (source.kind == null && data.BYTES_PER_ELEMENT === 1 && data.length === width * height) {
					for (let index = 0; index < data.length; index++) {
						const offset = index * 4;
						pixels.data[offset] = pixels.data[offset + 1] = pixels.data[offset + 2] = data[index];
						pixels.data[offset + 3] = 255;
					}
				} else if (source.kind === ImageKind.RGB_24BPP) {
					for (let index = 0; index < width * height; index++) {
						pixels.data[index * 4] = data[index * 3];
						pixels.data[index * 4 + 1] = data[index * 3 + 1];
						pixels.data[index * 4 + 2] = data[index * 3 + 2];
						pixels.data[index * 4 + 3] = 255;
					}
				} else if (source.kind === ImageKind.RGBA_32BPP) {
					pixels.data.set(data);
				} else {
					throw new Error(`Unsupported image pixel format ${source.kind} on page ${page.pageNumber}.`);
				}
				context.putImageData(pixels, 0, 0);
			}
			if (mask) {
				if (!state.fill) throw new Error(`Pattern-filled image masks are not supported on page ${page.pageNumber}.`);
				context.globalCompositeOperation = 'source-in';
				context.fillStyle = state.fill;
				context.fillRect(0, 0, width, height);
			}
			const transform = Util.transform(viewport.transform, matrix);
			const [a, b, c, d, e, f] = transform;
			const left = Math.min(e, a + e, c + e, a + c + e);
			const top = Math.min(f, b + f, d + f, b + d + f);
			const right = Math.max(e, a + e, c + e, a + c + e);
			const bottom = Math.max(f, b + f, d + f, b + d + f);
			const region = crop || { x: 0, y: 0, w: width, h: height };
			const scale = Math.min(
				300 / 72,
				region.w / Math.hypot(a, b),
				region.h / Math.hypot(c, d),
				3500 / Math.max(right - left, bottom - top)
			);
			if (!Number.isFinite(scale) || a * d === b * c) throw new Error(`Invalid image transform on page ${page.pageNumber}.`);
			outputCanvas.width = Math.max(1, Math.ceil((right - left) * scale));
			outputCanvas.height = Math.max(1, Math.ceil((bottom - top) * scale));
			const output = outputCanvas.getContext('2d');
			output.imageSmoothingEnabled = true;
			output.imageSmoothingQuality = 'high';
			// PDF image space starts at the bottom left; decoded pixels start at the top left.
			output.setTransform(a * scale, b * scale, -c * scale, -d * scale, (c + e - left) * scale, (d + f - top) * scale);
			output.globalAlpha = state.alpha;
			output.drawImage(sourceCanvas || drawable, region.x, region.y, region.w, region.h, 0, 0, 1, 1);
			const blob = await encodeImage(outputCanvas);
			assertCurrent();
			const bytes = await blob.arrayBuffer();
			const digest = await crypto.subtle.digest('SHA-256', bytes);
			const imageHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
			assertCurrent();
			images.push({
				left, top, right, bottom,
				paintOrder: images.length,
				record: {
					pageNumber: page.pageNumber, sourceWidth: region.w, sourceHeight: region.h,
					width: outputCanvas.width, height: outputCanvas.height, mimeType: blob.type,
					bytes, imageHash, pdfTransform: matrix.slice(),
					pageRotation: page.rotate, orientationApplied: true, dpi: scale * 72
				}
			});
		} finally {
			if (sourceCanvas) sourceCanvas.width = sourceCanvas.height = 0;
			outputCanvas.width = outputCanvas.height = 0;
		}
	}

	for (let index = 0; index < operators.fnArray.length; index++) {
		assertCurrent();
		const operation = operators.fnArray[index];
		const args = operators.argsArray[index];
		switch (operation) {
			case OPS.save:
			case OPS.beginGroup:
				stack.push({ ...state, matrix: state.matrix.slice() });
				break;
			case OPS.paintFormXObjectBegin:
				stack.push({ ...state, matrix: state.matrix.slice() });
				if (args[0]) state.matrix = Util.transform(state.matrix, args[0]);
				break;
			case OPS.restore:
			case OPS.endGroup:
			case OPS.paintFormXObjectEnd:
				if (!stack.length) throw new Error(`Unbalanced PDF graphics state on page ${page.pageNumber}.`);
				state = stack.pop();
				break;
			case OPS.transform:
				state.matrix = Util.transform(state.matrix, args);
				break;
			case OPS.setFillRGBColor:
				state.fill = args[0];
				break;
			case OPS.setFillColorN:
				state.fill = null;
				break;
			case OPS.setGState:
				for (const [name, value] of args[0]) if (name === 'ca') state.alpha = value;
				break;
			case OPS.paintImageXObject:
			case OPS.paintInlineImageXObject:
				await extractImage(args[0], state.matrix);
				break;
			case OPS.paintImageMaskXObject:
				await extractImage(args[0], state.matrix, true);
				break;
			case OPS.paintImageXObjectRepeat:
				for (let offset = 0; offset < args[3].length; offset += 2) {
					await extractImage(args[0], Util.transform(state.matrix, [args[1], 0, 0, args[2], args[3][offset], args[3][offset + 1]]));
				}
				break;
			case OPS.paintImageMaskXObjectRepeat:
				for (let offset = 0; offset < args[5].length; offset += 2) {
					await extractImage(args[0], Util.transform(state.matrix, [args[1], args[2], args[3], args[4], args[5][offset], args[5][offset + 1]]), true);
				}
				break;
			case OPS.paintInlineImageXObjectGroup:
				for (const entry of args[1]) await extractImage(args[0], Util.transform(state.matrix, entry.transform), false, entry);
				break;
			case OPS.paintImageMaskXObjectGroup:
				for (const entry of args[0]) await extractImage(entry, Util.transform(state.matrix, entry.transform), true);
				break;
			case OPS.paintSolidColorImageMask:
				await extractImage({ width: 1, height: 1, data: new Uint8Array([0]) }, state.matrix, true);
				break;
		}
	}

	const items = content.items.filter((item) => typeof item.str === 'string');
	// Join touching image regions in final page coordinates, after page rotation.
	// Keep separate groups wherever PDF text lies inside the proposed joined region.
	const textRegions = items.filter(item => item.str.trim()).map(item => {
		const matrix = Util.transform(viewport.transform, item.transform);
		const length = Math.hypot(matrix[0], matrix[1]);
		const height = Math.hypot(matrix[2], matrix[3]);
		const width = item.width * viewport.scale;
		const dx = length ? matrix[0] / length * width : width;
		const dy = length ? matrix[1] / length * width : 0;
		const hx = height ? matrix[2] / height * item.height * viewport.scale : 0;
		const hy = height ? matrix[3] / height * item.height * viewport.scale : -item.height * viewport.scale;
		const x = matrix[4], y = matrix[5];
		return {
			left: Math.min(x, x + dx, x + hx, x + dx + hx),
			top: Math.min(y, y + dy, y + hy, y + dy + hy),
			right: Math.max(x, x + dx, x + hx, x + dx + hx),
			bottom: Math.max(y, y + dy, y + hy, y + dy + hy)
		};
	});
	const groups = images.map(image => ({ ...image, members: [image] }));
	const joinTolerance = 1; // One PDF point allows for rounding at shared edges.
	let joined = true;
	while (joined) {
		joined = false;
		for (let first = 0; first < groups.length && !joined; first++) {
			for (let second = first + 1; second < groups.length; second++) {
				const a = groups[first], b = groups[second];
				const horizontal = Math.abs(a.top - b.top) <= joinTolerance && Math.abs(a.bottom - b.bottom) <= joinTolerance &&
					(Math.abs(a.right - b.left) <= joinTolerance || Math.abs(b.right - a.left) <= joinTolerance);
				const vertical = Math.abs(a.left - b.left) <= joinTolerance && Math.abs(a.right - b.right) <= joinTolerance &&
					(Math.abs(a.bottom - b.top) <= joinTolerance || Math.abs(b.bottom - a.top) <= joinTolerance);
				if (!horizontal && !vertical) continue;
				const left = Math.min(a.left, b.left), top = Math.min(a.top, b.top);
				const right = Math.max(a.right, b.right), bottom = Math.max(a.bottom, b.bottom);
				if (textRegions.some(text => text.left < right && text.right > left && text.top < bottom && text.bottom > top)) continue;
				groups[first] = { left, top, right, bottom, members: [...a.members, ...b.members] };
				groups.splice(second, 1);
				joined = true;
				break;
			}
		}
	}

	// Build one final blob and hash per group BEFORE numbering, markers and database writes.
	// The original tiles are only metadata; only the joined image is returned for storage/OCR.
	images.length = 0;
	for (const group of groups) {
		assertCurrent();
		if (group.members.length === 1) {
			images.push(group.members[0]);
			continue;
		}
		const width = group.right - group.left, height = group.bottom - group.top;
		const scale = Math.min(300 / 72, 3500 / Math.max(width, height),
			Math.max(...group.members.map(image => image.record.dpi / 72)));
		const canvas = document.createElement('canvas');
		canvas.width = Math.max(1, Math.ceil(width * scale));
		canvas.height = Math.max(1, Math.ceil(height * scale));
		try {
			const context = canvas.getContext('2d');
			context.fillStyle = '#ffffff';
			context.fillRect(0, 0, canvas.width, canvas.height);
			context.imageSmoothingEnabled = true;
			context.imageSmoothingQuality = 'high';
			// Preserve the original PDF painting order when edges overlap slightly.
			const members = group.members.sort((a, b) => a.paintOrder - b.paintOrder);
			for (const image of members) {
				const bitmap = await createImageBitmap(new Blob([image.record.bytes], { type: image.record.mimeType }));
				try {
					assertCurrent();
					context.drawImage(bitmap, (image.left - group.left) * scale, (image.top - group.top) * scale,
						(image.right - image.left) * scale, (image.bottom - image.top) * scale);
				} finally { bitmap.close(); }
			}
			const blob = await encodeImage(canvas);
			const bytes = await blob.arrayBuffer();
			const digest = await crypto.subtle.digest('SHA-256', bytes);
			const imageHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
			assertCurrent();
			images.push({
				left: group.left, top: group.top, right: group.right, bottom: group.bottom,
				record: {
					pageNumber: page.pageNumber, width: canvas.width, height: canvas.height,
					mimeType: blob.type, bytes, imageHash, pageRotation: page.rotate,
					orientationApplied: true, dpi: scale * 72,
					parts: members.map(image => ({
						left: image.left, top: image.top, right: image.right, bottom: image.bottom,
						sourceWidth: image.record.sourceWidth, sourceHeight: image.record.sourceHeight,
						pdfTransform: image.record.pdfTransform
					}))
				}
			});
			console.log(`[PDFExtraction] images-joined | page=${page.pageNumber} | parts=${members.length} | pixels=${canvas.width}x${canvas.height} | hash=${imageHash}`);
		} finally { canvas.width = canvas.height = 0; }
	}
	// Preserve PDF.js text order. Insert each image before the nearest following text
	// in its horizontal range; an image after the last text goes at the end of the page.
	for (const image of images) {
		image.insertAt = items.length;
		let nearestDistance = Infinity;
		for (let index = 0; index < items.length; index++) {
			const item = items[index];
			const matrix = Util.transform(viewport.transform, item.transform);
			const x = matrix[4];
			const y = matrix[5];
			const overlaps = x <= image.right && x + item.width * viewport.scale >= image.left;
			if (overlaps && y >= image.top && y - image.top < nearestDistance) {
				image.insertAt = index;
				nearestDistance = y - image.top;
			}
		}
	}
	images.sort((first, second) => first.insertAt - second.insertAt || first.top - second.top || first.left - second.left);
	// Detect orientation on the final composed pixels, keeping PDF placement unchanged.
	for (const [index, image] of images.entries()) {
		assertCurrent();
		const extension = image.record.mimeType === 'image/png' ? 'png' : 'webp';
		const oriented = await window.pdfWorkers.orientImage(new File([image.record.bytes], `pdf-page-${page.pageNumber}-image-${firstImageNumber + index}.${extension}`, { type: image.record.mimeType }), signal);
		assertCurrent();
		Object.assign(image.record, {
			placement: { x: image.left / viewport.width, y: image.top / viewport.height,
				width: (image.right - image.left) / viewport.width, height: (image.bottom - image.top) / viewport.height,
				pageRotation: page.rotate },
			bytes: oriented.bytes, imageHash: oriented.imageHash, mimeType: oriented.mimeType,
			width: oriented.width, height: oriented.height,
			orientationRotation: oriented.pageRotation, orientationDetected: oriented.orientationApplied, aiWarnings: oriented.aiWarnings || []
		});
		console.log(`[PDFExtraction] image-oriented | page=${page.pageNumber} | image=${firstImageNumber + index} | rotation=${oriented.pageRotation} | decided=${oriented.orientationApplied} | hash=${oriented.imageHash} | pixels=${oriented.width}x${oriented.height}`);
	}
	const parts = [];
	let imageIndex = 0;
	for (let index = 0; index <= items.length; index++) {
		while (imageIndex < images.length && images[imageIndex].insertAt === index) {
			const image = images[imageIndex].record;
			image.imageNumber = firstImageNumber + imageIndex;
			image.startMarker = `[Image START | Number: ${image.imageNumber} | SHA-256: ${image.imageHash}]`;
			image.endMarker = `[Image END | Number: ${image.imageNumber} | SHA-256: ${image.imageHash}]`;
			parts.push(`\n\n${image.startMarker}\n${image.endMarker}\n\n`);
			console.log(`[PDFExtraction] image-extracted | page=${page.pageNumber} | image=${image.imageNumber} | hash=${image.imageHash} | mimeType=${image.mimeType} | pixels=${image.width}x${image.height} | bytes=${image.bytes.byteLength} | pdfTransform=${JSON.stringify(image.pdfTransform)} | pageRotation=${image.pageRotation} | orientationApplied=true`);
			imageIndex++;
		}
		if (index === items.length) break;
		const item = items[index];
		parts.push(item.str);
		if (item.hasEOL) parts.push('\n');
		else if (item.str && !/\s$/.test(item.str) && items[index + 1]?.str && !/^\s/.test(items[index + 1].str)) {
			const next = items[index + 1];
			const dx = next.transform[4] - item.transform[4];
			const dy = next.transform[5] - item.transform[5];
			const length = Math.hypot(item.transform[0], item.transform[1]);
			const gap = length ? (dx * item.transform[0] + dy * item.transform[1]) / length - item.width : 0;
			if (gap > Math.max(0.1, item.height * 0.05)) parts.push(' ');
		}
	}
	// Clean document text while preserving the markers linking images to OCR.
	const text = parts.join('').split(/(\[Image (?:START|END) \| Number: \d+ \| SHA-256: [a-f0-9]+\])/g)
		.map((part, index) => index % 2 ? part : window.textCleaner.clean(part.replace(/\u0000/g, '')))
		.filter(Boolean).join(' ');
	console.log(`[PDFExtraction] page-extracted | page=${page.pageNumber} | characters=${text.length} | images=${images.length}`);
	return { text, images: images.map((image) => image.record) };
};
