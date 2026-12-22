(() => {
	const ORIENTATION_PREVIEW_MAX_DIMENSION = 900;
	const MINIMUM_INK_RATIO = 0.003;
	const MAXIMUM_INK_RATIO = 0.55;
	const MINIMUM_AXIS_CONFIDENCE = 0.12;

	function findOtsuThreshold(histogram, pixelCount) {
		let totalBrightness = 0;
		for (let brightness = 0; brightness < histogram.length; brightness++) {
			totalBrightness += brightness * histogram[brightness];
		}

		let backgroundPixels = 0;
		let backgroundBrightness = 0;
		let greatestVariance = 0;
		let threshold = 127;

		for (let brightness = 0; brightness < histogram.length; brightness++) {
			backgroundPixels += histogram[brightness];
			if (backgroundPixels === 0) continue;

			const foregroundPixels = pixelCount - backgroundPixels;
			if (foregroundPixels === 0) break;

			backgroundBrightness += brightness * histogram[brightness];
			const backgroundMean = backgroundBrightness / backgroundPixels;
			const foregroundMean = (totalBrightness - backgroundBrightness) / foregroundPixels;
			const variance = backgroundPixels * foregroundPixels * Math.pow(backgroundMean - foregroundMean, 2);

			if (variance > greatestVariance) {
				greatestVariance = variance;
				threshold = brightness;
			}
		}

		return Math.min(210, threshold);
	}

	function projectionVariation(counts, lineLength) {
		const densities = counts.map((count) => count / lineLength);
		const mean = densities.reduce((sum, density) => sum + density, 0) / densities.length;
		const variance = densities.reduce((sum, density) => sum + Math.pow(density - mean, 2), 0) / densities.length;
		return Math.sqrt(variance);
	}

	async function detectTextAxis(imageUrl) {
		const source = await createImageBitmap(await (await fetch(imageUrl)).blob());
		const scale = Math.min(1, ORIENTATION_PREVIEW_MAX_DIMENSION / Math.max(source.width, source.height));
		const width = Math.max(1, Math.round(source.width * scale));
		const height = Math.max(1, Math.round(source.height * scale));
		const canvas = new OffscreenCanvas(width, height);
		canvas.width = width;
		canvas.height = height;
		const context = canvas.getContext('2d', { willReadFrequently: true });
		context.drawImage(source, 0, 0, width, height);
		source.close();

		const pixels = context.getImageData(0, 0, width, height).data;
		const histogram = new Uint32Array(256);
		for (let offset = 0; offset < pixels.length; offset += 4) {
			const brightness = Math.round((pixels[offset] * 0.299) + (pixels[offset + 1] * 0.587) + (pixels[offset + 2] * 0.114));
			histogram[brightness]++;
		}

		const threshold = findOtsuThreshold(histogram, width * height);
		const rowInk = new Uint32Array(height);
		const columnInk = new Uint32Array(width);
		let inkPixels = 0;

		for (let y = 0; y < height; y++) {
			for (let x = 0; x < width; x++) {
				const offset = (y * width + x) * 4;
				const brightness = (pixels[offset] * 0.299) + (pixels[offset + 1] * 0.587) + (pixels[offset + 2] * 0.114);
				if (pixels[offset + 3] > 32 && brightness <= threshold) {
					rowInk[y]++;
					columnInk[x]++;
					inkPixels++;
				}
			}
		}

		canvas.width = canvas.height = 0;
		const inkRatio = inkPixels / (width * height);
		const horizontalScore = projectionVariation(Array.from(rowInk), width);
		const verticalScore = projectionVariation(Array.from(columnInk), height);
		const scoreTotal = horizontalScore + verticalScore;
		const confidence = scoreTotal > 0 ? Math.abs(horizontalScore - verticalScore) / scoreTotal : 0;
		const hasUsableInk = inkRatio >= MINIMUM_INK_RATIO && inkRatio <= MAXIMUM_INK_RATIO;
		const axis = hasUsableInk && confidence >= MINIMUM_AXIS_CONFIDENCE
			? (horizontalScore >= verticalScore ? 'horizontal' : 'vertical')
			: 'unknown';

		return {
			axis,
			confidence,
			horizontalScore,
			verticalScore,
			inkRatio,
			threshold,
			previewWidth: width,
			previewHeight: height
		};
	}

	globalThis.detectTextAxis = detectTextAxis;
})();
