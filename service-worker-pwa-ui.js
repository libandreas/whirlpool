if (!window.desktopPlatform && ['https:', 'http:'].includes(location.protocol) && 'serviceWorker' in navigator) {
	const installButton = document.getElementById('install-app');
	if (installButton) {
		const banner = installButton.closest('.install-app-banner');
		let pendingPrompt = null;
		window.addEventListener('beforeinstallprompt', event => {
			event.preventDefault();
			pendingPrompt = event;
			banner.hidden = false;
		});
		installButton.addEventListener('click', async () => {
			if (!pendingPrompt) return;
			const prompt = pendingPrompt;
			pendingPrompt = null;
			banner.hidden = true;
			try {
				await prompt.prompt();
			} catch (error) {
				console.warn(`[PWA] Install failed: ${error.message} (${error.code ?? error.name})`);
			}
		});
		window.addEventListener('appinstalled', () => {
			pendingPrompt = null;
			banner.hidden = true;
		});
	}

	const workerUrl = new URL('service-worker-pwa.js', document.currentScript.src);
	window.addEventListener('load', async () => {
		try {
			await navigator.serviceWorker.register(workerUrl, {
				scope: location.pathname,
				updateViaCache: 'none'
			});
		} catch (error) {
			console.warn(`[PWA] Registration failed: ${error.message}`);
		}
	});
}
