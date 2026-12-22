let orientationModel;
self.onmessage = async ({ data: { file, osdBytes } }) => {
	if (osdBytes) { orientationModel = osdBytes; return; }
	let detector;
	let bitmap;
	const url = URL.createObjectURL(file);
	try {
		importScripts('orientation-detector.js', 'tesseract.min.js');
		const axis = await detectTextAxis(url);
		bitmap = await createImageBitmap(file);
		const previewScale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
		const preview = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * previewScale)), Math.max(1, Math.round(bitmap.height * previewScale)));
		const previewContext = preview.getContext('2d');
		previewContext.fillStyle = '#fff';
		previewContext.fillRect(0, 0, preview.width, preview.height);
		previewContext.drawImage(bitmap, 0, 0, preview.width, preview.height);

		let modelBytes = orientationModel;
		if (!modelBytes) {
			self.postMessage({ type: 'model-progress', status: 'loading-model', model: 'OCR orientation' });
			const response = await fetch(new URL('../tessdata/osd.traineddata.gz', self.location.href));
			if (!response.ok) throw new Error(`OCR orientation model unavailable: HTTP ${response.status}`);
			modelBytes = await response.arrayBuffer();
		}
		detector = await Tesseract.createWorker([{ code: 'osd', data: new Uint8Array(modelBytes) }], Tesseract.OEM.TESSERACT_ONLY, {
			workerPath: new URL('worker.min.js', self.location.href).href,
			corePath: new URL('tesseract-core-simd.wasm.js', self.location.href).href,
			langPath: new URL('../tessdata', self.location.href).href,
			workerBlobURL: false, legacyCore: true, legacyLang: true,
			cacheMethod: 'none'
		});
		const png = await preview.convertToBlob({ type: 'image/png' });
		self.postMessage({ type: 'model-progress', status: 'model-ready', model: 'OCR orientation' });
		let data = { orientation_degrees: null, orientation_confidence: 0 };
		({ data } = await detector.detect(new Uint8Array(await png.arrayBuffer())));
		// Equal weights initially; these scores are evidence strengths, not probabilities.
		const hasUsableInk = axis.inkRatio >= 0.003 && axis.inkRatio <= 0.55;
		const axisTotal = axis.horizontalScore + axis.verticalScore;
		const horizontalEvidence = hasUsableInk && axisTotal > 0 ? axis.horizontalScore / axisTotal : 0.5;
		const verticalEvidence = hasUsableInk && axisTotal > 0 ? axis.verticalScore / axisTotal : 0.5;
		const hasOrientation = [0, 90, 180, 270].includes(data.orientation_degrees);
		const confidence = hasOrientation && Number.isFinite(data.orientation_confidence)
			? Math.max(0, data.orientation_confidence) : 0;
		const tesseractStrength = confidence / (confidence + 5);
		const tesseractRotation = hasOrientation ? (360 - data.orientation_degrees) % 360 : null;
		const scores = [0, 90, 180, 270].map(degrees => {
			const mechanical = degrees % 180 === 0 ? horizontalEvidence : verticalEvidence;
			const tesseract = 0.5 + (degrees === tesseractRotation ? 0.5 : -0.5) * tesseractStrength;
			return { degrees, mechanical, tesseract, total: 0.5 * mechanical + 0.5 * tesseract };
		});
		const ranked = [...scores].sort((first, second) => second.total - first.total);
		const margin = ranked[0].total - ranked[1].total;
		const decided = margin >= 0.03;
		const rotation = decided ? ranked[0].degrees : 0;
		const swapped = rotation === 90 || rotation === 270;
		const canvas = new OffscreenCanvas(swapped ? bitmap.height : bitmap.width, swapped ? bitmap.width : bitmap.height);
		const context = canvas.getContext('2d');
		context.translate(canvas.width / 2, canvas.height / 2);
		context.rotate(rotation * Math.PI / 180);
		context.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
		const blob = rotation ? await canvas.convertToBlob({ type: 'image/webp', quality: 0.95 }) : file;
		const bytes = await blob.arrayBuffer();
		const digest = await crypto.subtle.digest('SHA-256', bytes);
		const imageHash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
		console.log(`[ImageParser] orientation | filename=${JSON.stringify(file.name)} | horizontalScore=${axis.horizontalScore} | verticalScore=${axis.verticalScore} | axisConfidence=${axis.confidence} | tesseractDegrees=${data.orientation_degrees} | tesseractConfidence=${data.orientation_confidence} | scores=${JSON.stringify(scores)} | margin=${margin} | decided=${decided} | rotation=${rotation} | pixels=${canvas.width}x${canvas.height}`);
		self.postMessage({ image: {
			pageNumber: 1, imageNumber: 1, sourceWidth: bitmap.width, sourceHeight: bitmap.height,
			width: canvas.width, height: canvas.height, mimeType: blob.type, bytes, imageHash,
			pageRotation: rotation, orientationApplied: decided,
			startMarker: `[Image START | Number: 1 | SHA-256: ${imageHash}]`,
			endMarker: `[Image END | Number: 1 | SHA-256: ${imageHash}]`
		} }, [bytes]);
	} catch (error) {
		self.postMessage({ error: error?.message || String(error), errorName: error?.name });
	} finally {
		if (detector) await detector.terminate();
		bitmap?.close();
		URL.revokeObjectURL(url);
	}
};
