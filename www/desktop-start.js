// Shared desktop notice: the backend retains the flag until the UI can consume it.
(() => {
 let running = false;
 let pending = false;
 async function showServerReuse() {
  pending = true;
  if (running || document.readyState !== 'complete' || typeof window.desktopConsumeServerReuse !== 'function' || typeof trigger_notice !== 'function') return;
  running = true;
  try {
   while (pending) {
    pending = false;
    if (await window.desktopConsumeServerReuse()) trigger_notice((greekUI ? 'Η σύνδεση με τον υπολογιστή είναι ήδη ενεργή σε άλλο παράθυρο. Θα χρησιμοποιηθεί η ίδια σύνδεση.' : 'Computer access is already running in another host window. Reusing the existing connection.'));
   }
  } catch (error) { console.error('[Desktop] server reuse notice failed:', error); }
  finally { running = false; }
 }
 window.addEventListener('load', showServerReuse);
 window.addEventListener('desktop-files-available', showServerReuse);
 if (document.readyState === 'complete') void showServerReuse();
})();

(() => {
	let importing = false;
	let notified = false;

	function reportError(error, filename) {
		const message = document.createElement('span');
		message.textContent = filename ? `${filename}: ${error.message}` : error.message;
		console.error(`[Whirlpool Desktop] ${message.textContent}`);
		trigger_error(message.innerHTML);
	}

	async function importFiles() {
		if (typeof window.desktopNextFiles !== 'function') return;
		notified = true;
		if (importing || document.readyState !== 'complete') return;
		importing = true;
		try {
			while (notified) {
				notified = false;
				let batch;
				while ((batch = await window.desktopNextFiles())) {
					for (const message of batch.errors || []) reportError(new Error(message));
					const folders = batch.files.filter(entry => entry.kind === 'directory');
					if (folders.length) {
						const errors = [];
						try {
							await window.folderAccessRecoveryPromise;
							const handles = folders.map(entry => new window.FileSystemDirectoryHandle(entry.name, entry.path));
							await window.activateDirectoryHandle(handles, null, errors);
						} catch (error) {
							reportError(error);
						}
						for (const message of errors) reportError(new Error(message));
					}
					for (const entry of batch.files) {
						if (entry.kind !== 'file') continue;
						try {
							const handle = new window.FileSystemFileHandle(entry.name, entry.path);
							const file = await handle.getFile();
							file.explorerPath = Promise.resolve(entry.path);
							await window.runPdfCommand('open-files', { files: [file] });
						} catch (error) {
							reportError(error, entry.name);
						}
					}
					await window.desktopAcknowledgeFiles(batch.id);
				}
			}
		} catch (error) {
			reportError(error);
		} finally {
			importing = false;
		}
	}

	window.addEventListener('load', importFiles);
	window.addEventListener('desktop-files-available', importFiles);
})();
