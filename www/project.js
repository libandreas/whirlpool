(() => {
	const button = document.getElementById('open-pdf-folder-button');
	const entries = new Map();
	const folders = new Map();
	let state = '';
	let revision = 0;
	let scanning = Promise.resolve();
	let snapshotDatabase;

	async function folderSnapshot(id, files) {
		if (!snapshotDatabase) {
			snapshotDatabase = new Promise((resolve, reject) => {
				const request = indexedDB.open('pdf-folder-snapshots', 1);
				request.onupgradeneeded = () => request.result.createObjectStore('folders');
				request.onsuccess = () => resolve(request.result);
				request.onerror = () => reject(request.error);
			});
		}
		const database = await snapshotDatabase;
		return new Promise((resolve, reject) => {
			const transaction = database.transaction('folders', files ? 'readwrite' : 'readonly');
			const store = transaction.objectStore('folders');
			const request = files ? store.put(files, id) : store.get(id);
			transaction.oncomplete = () => resolve(request.result);
			transaction.onabort = () => reject(transaction.error);
		});
	}

	window.pdfProjectAccess = {
		get active() { return window.accessDirectories.some(directory => directory.granted); },
		folderIds(hash) { return [...new Set((entries.get(hash)?.locations || []).map(location => location.folderId))]; },
		async desktopFile(hash, folderId) {
			const location = entries.get(hash)?.locations.find(location => location.folderId === folderId);
			if (!location) throw new DOMException('File location is no longer indexed.', 'NotFoundError');
			return location.parent.getFileHandle(location.handle.name);
		},
		relativePath(hash, folderId) { return entries.get(hash).locations.find(location => location.folderId === folderId).relativePath; },
		async load() {
			let pending;
			do { pending = scanning; await pending; } while (pending !== scanning);
			return Array.from(entries.values());
		},
		async read(hash) {
			const entry = entries.get(hash);
			const location = entry?.locations.find(location => window.accessDirectories.some(directory => directory.id === location.folderId && directory.granted));
			if (!location) throw new Error('Folder access is no longer available.');
			let file;
			try {
				file = await location.handle.getFile();
			} catch (error) {
				if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
					const directory = window.accessDirectories.find(directory => directory.id === location.folderId);
					if (directory) directory.granted = false;
					updateFolderAccessButton();
				}
				throw error;
			}
			if (file.size !== location.size || file.lastModified !== location.lastModified) {
				throw new Error(`${file.name} changed. Use Reset Indexing to update the folder.`);
			}
			const source = new File([file], file.name, { type: entry.type, lastModified: file.lastModified });
			source.relativePath = location.relativePath;
			source.documentHash = hash;
			source.source = 'project';
			return source;
		},
		refresh(force = false) {
			const current = window.accessDirectories.map(directory => ({ ...directory }));
			const nextState = JSON.stringify(current.map(({ id, granted }) => [id, granted]));
			if (!force && state === nextState) return scanning;
			state = nextState;
			const scanRevision = ++revision;
			for (const [id] of folders) {
				if (force || !current.some(directory => directory.id === id && directory.granted)) folders.delete(id);
			}
			scanning = (async () => {
				for (const directory of current.filter(directory => directory.granted)) {
					if (scanRevision !== revision) return;
					if (folders.has(directory.id)) continue;
					const files = [];
					const desktop = Boolean(window.desktopPlatform);
					let previous = new Map();
					const snapshot = new Map();
					if (desktop && !force) {
						try { previous = await folderSnapshot(directory.id) || previous; }
						catch (error) { trigger_error(`${error.name}: ${error.message}`); }
					}
					let hasFiles = false;
					let complete = true;
					function reportScanError(path, error) {
						complete = false;
						if (window.skipDeniedScanEntry?.(path, error)) return;
						console.warn(`[ProjectAccess] scan-failed | folder=${JSON.stringify(directory.handle.name)} | path=${JSON.stringify(path)} | message=${error.message}`);
						document.dispatchEvent(new CustomEvent('pdf-document-error', {
							detail: { message: `${path}: ${error.name}: ${error.message}` }
						}));
					}
					async function collect(handle, prefix) {
						for await (const child of handle.values()) {
							if (scanRevision !== revision) return;
							const relativePath = prefix + child.name;
							if (child.kind === 'directory') {
								try {
									await collect(child, relativePath + '/');
								} catch (error) {
									if (scanRevision !== revision) return;
									reportScanError(relativePath, error);
								}
								continue;
							}
							hasFiles = true;
							try {
								let metadata = previous.get(relativePath);
								if (!metadata || metadata.size !== child.size || metadata.lastModified !== child.lastModified) {
									const file = await child.getFile();
									const bytes = await file.arrayBuffer();
									metadata = { size: file.size, lastModified: file.lastModified };
									try { metadata.type = window.textFile.isSupportedFilesWhirlpool(file, bytes); }
									catch {
										if (desktop) snapshot.set(relativePath, metadata);
										continue;
									}
									const digest = await crypto.subtle.digest('SHA-256', bytes);
									metadata.hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
								}
								if (desktop) snapshot.set(relativePath, metadata);
								const { hash, type, size, lastModified } = metadata;
								if (!hash) continue;
								files.push({ hash, contentHash: hash, source: 'project', filename: child.name, relativePath, type,
									locations: [{ folderId: directory.id, parent: handle, handle: child, relativePath, size, lastModified }] });
							} catch (error) {
								if (scanRevision !== revision) return;
								reportScanError(relativePath, error);
							}
						}
					}
					try {
						await collect(directory.handle, '');
						if (scanRevision !== revision) return;
						folders.set(directory.id, { files, hasFiles, complete });
						if (desktop) {
							try { await folderSnapshot(directory.id, snapshot); }
							catch (error) { trigger_error(`${error.name}: ${error.message}`); }
						}
						console.log(`[ProjectAccess] scan-complete | folder=${JSON.stringify(directory.handle.name)} | files=${files.length} | revision=${scanRevision}`);
					} catch (error) {
						if (scanRevision !== revision) return;
						const saved = window.accessDirectories.find(item => item.id === directory.id);
						if (saved) saved.granted = false;
						document.dispatchEvent(new CustomEvent('pdf-document-error', { detail: { message: error.message } }));
					}
				}
				if (scanRevision !== revision) return;
				entries.clear();
				for (const directory of window.accessDirectories.filter(directory => directory.granted)) {
					for (const file of folders.get(directory.id)?.files || []) {
						if (entries.has(file.hash)) entries.get(file.hash).locations.push(...file.locations);
						else entries.set(file.hash, { ...file, locations: [...file.locations] });
					}
				}
				state = JSON.stringify(window.accessDirectories.map(({ id, granted }) => [id, granted]));
				updateFolderAccessButton();
			})();
			return scanning;
		}
	};

	const sourceButtons = document.querySelectorAll('[data-folder-source]');
	const paths = JSON.parse(document.getElementById('desktop-folders').textContent);
	const viberDefaults = paths.Viber[window.desktopPlatform];
	const viberSettings = document.getElementById('viber-files-settings');
	const viberFields = [...viberSettings.querySelectorAll('input')];
	let viberUpdate = Promise.resolve();
	if (viberDefaults && window.hostStdio) {
		viberSettings.hidden = false;
		const key = 'viberFolders.' + window.desktopPlatform;
		for (const [index, field] of viberFields.entries()) {
			field.placeholder = viberDefaults[index] || '';
			field.value = localStorage.getItem(key + '.' + field.id) || field.placeholder;
			if (field.id === 'viber-documents' && field.placeholder.startsWith('*/')) {
				field.labels[0].textContent = greekUI ? 'Έγγραφα και λήψεις' : 'Documents and Downloads';
			} else if (!field.placeholder) {
				field.labels[0].textContent = greekUI ? 'Πρόσθετος φάκελος (προαιρετικά)' : 'Additional folder (optional)';
			}
		}

		function saveViberFolders() {
			try {
				for (const field of viberFields) {
					field.value = field.value.trim() || field.placeholder;
					const storageKey = key + '.' + field.id;
					if (field.value === field.placeholder) localStorage.removeItem(storageKey);
					else localStorage.setItem(storageKey, field.value);
				}
			} catch (error) {
				trigger_error(`${error.name}: ${error.message}`);
				return;
			}
			viberUpdate = viberUpdate.then(async () => {
				await window.folderAccessRecoveryPromise;
				const connected = window.accessDirectories.find(item => item.source === 'Viber');
				if (connected) await removeFolderAccess(connected.id);
			}).catch(error => trigger_error(`${error.name}: ${error.message}`));
		}

		viberSettings.addEventListener('change', saveViberFolders);
		document.getElementById('viber-reset').addEventListener('click', () => {
			for (const field of viberFields) field.value = field.placeholder;
			saveViberFolders();
		});
	}
	for (const sourceButton of sourceButtons) {
		sourceButton.addEventListener('click', async () => {
			if (!window.hostStdio || !window.desktopPlatform) {
				trigger_notice((greekUI ? 'Δεν διατίθεται στην έκδοση για προγράμματα περιήγησης.' : 'Not available on the browser version.'));
				return;
			}
			const source = sourceButton.dataset.folderSource;
			sourceButton.disabled = true;
			try {
				await window.folderAccessRecoveryPromise;
				if (source === 'Viber') await viberUpdate;
				const connected = window.accessDirectories.find(item => item.source === source && item.granted);
				if (connected) {
					await removeFolderAccess(connected.id);
					return;
				}
				const candidates = paths[source][window.desktopPlatform];
				if (!candidates) throw new Error(`${source} is unavailable on ${window.desktopPlatform}.`);
				const selected = source === 'Viber'
					? [...new Set(viberFields.map(field => field.value.trim() || field.placeholder).filter(Boolean))]
					: candidates;
				const defaults = selected.filter(path => candidates.includes(path));
				const results = await Promise.allSettled(defaults.map(path => window.getDirectoryHandlesFromPath(path, source)));
				const handles = [];
				const errors = [];
				for (const path of selected) {
					if (candidates.includes(path)) continue;
					try {
						const handle = new window.FileSystemDirectoryHandle(source, path);
						if (await handle.queryPermission() !== 'granted') {
							await handle.requestPermission();
						}
						handles.push(handle);
					} catch (error) {
						if (error.name !== 'NotFoundError') errors.push(`${path}: ${error.name}: ${error.message}`);
					}
				}
				for (const result of results) {
					if (result.status === 'fulfilled') {
						handles.push(...result.value.handles);
						errors.push(...result.value.errors);
					} else {
						const error = result.reason;
						if (error.name !== 'NotFoundError') errors.push(`${error.name}: ${error.message}`);
					}
				}
				let empty = true;
				if (handles.length) {
					const pathsToScan = new Set(handles.map(handle => handle._path));
					for (const directory of window.accessDirectories) {
						if (pathsToScan.has(directory.handle._path)) folders.delete(directory.id);
					}
					state = '';
					if (await activateDirectoryHandle(handles, source, errors)) {
						await window.pdfProjectAccess.refresh();
						await window.pdfProjectAccess.load();
						const selectedDirectories = window.accessDirectories.filter(directory => pathsToScan.has(directory.handle._path));
						empty = selectedDirectories.every(directory => {
							const scan = folders.get(directory.id);
							return directory.granted && scan?.complete && !scan.hasFiles;
						});
					}
				}
				if (errors.length) trigger_error(errors.join('\n'));
				else if (empty) trigger_notice((greekUI ? `Δεν βρέθηκαν αρχεία ${source}. Βεβαιωθείτε ότι έχετε εγκαταστήσει και χρησιμοποιείτε το ${source} σε αυτόν τον υπολογιστή.` : `No ${source} files found. Make sure ${source} is installed and that you use it on this computer.`));
			} catch (error) {
				trigger_error(`${error.name}: ${error.message}`);
			} finally {
				sourceButton.disabled = false;
			}
		});
	}

	button.hidden = typeof window.showDirectoryPicker !== 'function';
	document.getElementById('menu-connect-folder-item').hidden = button.hidden;
	button.addEventListener('click', handleFolderAccessButtonClick);
	document.addEventListener('project-access-state-changed', async () => {
		for (const sourceButton of sourceButtons) {
			const connected = window.accessDirectories.some(item => item.source === sourceButton.dataset.folderSource && item.granted);
			sourceButton.setAttribute('aria-pressed', String(connected));
			document.querySelector(`#nav [data-source-action="${sourceButton.id}"]`).setAttribute('aria-pressed', String(connected));
		}
		const nextState = JSON.stringify(window.accessDirectories.map(({ id, granted }) => [id, granted]));
		if (state === nextState) return;
		try {
			await window.pdfProjectAccess.refresh();
			document.dispatchEvent(new Event('pdf-sources-changed'));
		} catch (error) {
			document.dispatchEvent(new CustomEvent('pdf-document-error', { detail: { message: error.message } }));
		}
	});
})();
