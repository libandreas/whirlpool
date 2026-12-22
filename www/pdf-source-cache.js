(() => {
	const CACHE_NAME = 'pdf-original-files-v1';
	// Cache API requires HTTP(S) keys, including inside an extension. This is never fetched.
	const CACHE_ROOT = 'https://pdf-cache.invalid/';
	const MANIFEST_URL = `${CACHE_ROOT}selection.json`;
	const pendingPaths = new Map();

	window.pdfSourceCache = {
		async revealFile(hash, getFolderFile) {
			try {
				const path = getFolderFile ? (await getFolderFile())._path : localStorage.getItem('whirlpool-file-path:' + hash);
				if (!path) {
					trigger_warning('Connect the folder containing this file to open its location in your file manager.');
					return;
				}
				let options;
				if (/Windows/i.test(navigator.userAgent)) {
					options = {
						suggestedShell: 'powershell',
						command: '$path = [Console]::In.ReadToEnd(); Start-Process explorer.exe -ArgumentList (\'/select,"\' + $path + \'"\') -ErrorAction Stop',
						stdin: path
					};
				} else if (window.desktopPlatform === 'darwin' || /Macintosh|Mac OS X/i.test(navigator.userAgent)) {
					await window.revealDesktopFile(path);
					return;
				} else if (/Linux/i.test(navigator.userAgent)) {
					options = {
						suggestedShell: '/bin/bash',
						command: `IFS= read -r -d "" path || exit 1
gdbus=gdbus
if [[ -n "$SNAP" ]]; then gdbus="$SNAP/gnome-platform/usr/bin/gdbus"; fi
exec "$gdbus" call --session --dest org.freedesktop.portal.Desktop --object-path /org/freedesktop/portal/desktop --method org.freedesktop.portal.OpenURI.OpenDirectory "" 3 "{}" 3<"$path"`,
						stdin: path + '\0'
					};
				} else {
					trigger_notice('Unsupported operating system.');
					return;
				}
				const stream = window.hostStdio.start({ ...options, closeStdin: true });
				let stderr = '';
				let failed = false;
				stream.onStderr(chunk => { stderr += chunk; });
				stream.onError(error => { failed = true; trigger_error(error); });
				stream.onClose(({ code }) => {
					if (!failed && code !== 0) trigger_error(new Error(`File manager exited with code ${code}. ${stderr.trim()}`));
				});
			} catch (error) {
				trigger_error(error);
			}
		},
		async readFile(hash) {
			const cache = await caches.open(CACHE_NAME);
			const manifest = await cache.match(MANIFEST_URL);
			const entries = manifest ? await manifest.json() : [];
			const entry = entries.find(item => item.hash === hash);
			if (!entry) throw new Error('Original file is no longer available in the cache. Open the file again.');
			const blob = await this.read(hash);
			return new File([blob], entry.name, { type: blob.type, lastModified: entry.lastModified });
		},
		async read(hash) {
			const response = await caches.match(`${CACHE_ROOT}files/${hash}`, { cacheName: CACHE_NAME });
			console.log(`[PDFSourceCache] read | hash=${hash} | found=${Boolean(response)} | status=${response?.status ?? ''} | type=${response?.headers.get('Content-Type') || ''}`);
			if (!response) throw new Error('Original file is no longer available in the cache. Open the file again.');
			if (!response.ok) throw new Error(`Cached file could not be read: ${response.status}`);
			return response.blob();
		},
		async add(files, assertCurrent, onProgress) {
			const entries = [];
			const cache = await caches.open(CACHE_NAME);
			const manifest = await cache.match(MANIFEST_URL);
			const selection = manifest ? await manifest.json() : [];
			let prepared = 0;
			for (let file of files) {
				const handle = file.kind === 'file' ? file : null;
				try {
				if (handle) {
					file = await handle.getFile();
					file.explorerPath = Promise.resolve(handle._path);
					assertCurrent();
				}
				const originalBytes = await file.arrayBuffer();
				assertCurrent();
				const type = window.textFile.isSupportedFilesWhirlpool(file, originalBytes);
				const digest = await crypto.subtle.digest('SHA-256', originalBytes);
				const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
				assertCurrent();
				if (file.explorerPath) {
					const key = 'whirlpool-file-path:' + hash;
					const request = file.explorerPath;
					pendingPaths.set(hash, request);
					request.then(path => {
						if (pendingPaths.get(hash) !== request) return;
						pendingPaths.delete(hash);
						if (path) localStorage.setItem(key, path);
						else localStorage.removeItem(key);
						document.dispatchEvent(new CustomEvent('pdf-explorer-path', { detail: hash }));
					}).catch(error => console.warn(`[Explorer] path update failed | hash=${hash} | error=${error.message}`));
				}
				if (selection.some(entry => entry.hash === hash)) {
					console.info(`[PDFSourceCache] already imported | file=${JSON.stringify(file.name)} | hash=${hash}`);
					continue;
				}
				// Optional WebP conversion, disabled to preserve original files.
				// if (type.startsWith('image/')) {
				// 	const imageUrl = URL.createObjectURL(new Blob([originalBytes], { type }));
				// 	const image = new Image();
				// 	try {
				// 		image.src = imageUrl;
				// 		await image.decode();
				// 		const scale = Math.min(1, 3500 / Math.max(image.naturalWidth, image.naturalHeight));
				// 		const canvas = new OffscreenCanvas(Math.max(1, Math.round(image.naturalWidth * scale)), Math.max(1, Math.round(image.naturalHeight * scale)));
				// 		const context = canvas.getContext('2d');
				// 		context.imageSmoothingQuality = 'high';
				// 		context.drawImage(image, 0, 0, canvas.width, canvas.height);
				// 		const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.95 });
				// 		const preparedFile = new File([blob], file.name, { type: blob.type, lastModified: file.lastModified });
				// 		preparedFile.relativePath = file.webkitRelativePath || file.relativePath || file.name;
				// 		file = preparedFile;
				// 	} finally {
				// 		URL.revokeObjectURL(imageUrl);
				// 	}
				// }
				const source = new File([originalBytes], file.name, { type, lastModified: file.lastModified });
				source.relativePath = file.webkitRelativePath || file.relativePath || file.name;
				file = source;
				assertCurrent();
				if (!selection.some(entry => entry.hash === hash)) {
					const url = `${CACHE_ROOT}files/${hash}`;
					await cache.put(url, new Response(file, { headers: { 'Content-Type': file.type || 'application/pdf' } }));
					assertCurrent();
					selection.push({ hash, hashVersion: 2, url, name: file.name, relativePath: file.webkitRelativePath || file.relativePath || file.name, lastModified: file.lastModified });
					await cache.put(MANIFEST_URL, new Response(JSON.stringify(selection), { headers: { 'Content-Type': 'application/json' } }));
					entries.push({ hash, file });
				}
				assertCurrent();
				} catch (error) {
					assertCurrent();
					const message = `${file.name}: ${handle ? formatOriginalError(error) : error.message}`;
					if (handle) trigger_error(message);
					document.dispatchEvent(new CustomEvent('pdf-document-error', { detail: { message } }));
				} finally {
					onProgress(++prepared, files.length);
				}
			}
			console.log(`[PDFSourceCache] selection-saved | files=${selection.length} | names=${JSON.stringify(selection.map(entry => entry.name))}`);
			return entries;
		},
		async load() {
			const cache = await caches.open(CACHE_NAME);
			const manifest = await cache.match(MANIFEST_URL);
			if (!manifest) return [];
			const entries = [];
			for (const entry of await manifest.json()) {
				const response = await cache.match(entry.url);
				if (!response) {
					console.error(`[PDFSourceCache] cached-file-missing | file=${JSON.stringify(entry.name)} | hash=${entry.hash}`);
					continue;
				}
				const file = new File([await response.blob()], entry.name, { type: response.headers.get('Content-Type') || 'application/pdf', lastModified: entry.lastModified });
				file.relativePath = entry.relativePath;
				entries.push({ hash: entry.hash, file });
			}
			console.log(`[PDFSourceCache] selection-restored | files=${entries.length}`);
			return entries;
		},
		async clear() {
			pendingPaths.clear();
			await caches.delete(CACHE_NAME);
			for (const key of Object.keys(localStorage)) {
				if (key.startsWith('whirlpool-file-path:')) localStorage.removeItem(key);
			}
			console.log(`[PDFSourceCache] cleared | cache=${CACHE_NAME}`);
			document.dispatchEvent(new Event('pdf-sources-changed'));
		}
	};
})();
