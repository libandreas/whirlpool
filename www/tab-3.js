const APP_HOST_PORT = 3212;
const greekUI = document.documentElement.lang === 'el-GR';
window.folderAccessNamespace = new URL('index.html', location.href).pathname;
window.appVersionManifestUrl = 'https://libandreas.github.io/whirlpool/manifest-3.webmanifest';
document.documentElement.classList.toggle('greek-language', greekUI);
window.folderAccessReadOnly = true; // Ζητάμε μόνο ανάγνωση στους συνδεδεμένους φακέλους.
const MSG_MANAGER_TRIAL_DAYS = 14;
const APP_MARKETPLACE_PURCHASE_URL = 'https://andreaspa.gumroad.com/l/whirlpool';
const MSG_MANAGER_TRIAL_APP_NAME = 'Whirlpool';
const APP_SOCIAL_SHARE_URL = 'https://libandreas.github.io/whirlpool/';
const APP_GUMROAD_PRODUCT_IDS = [
	'JkyP1zjYtF0ntHUW_e6w0Q==', // Το ενεργό Gumroad product id για την άδεια.
];
const APP_MARKETPLACE_REVIEW_URL = 'https://chromewebstore.google.com/detail/nnoblklejodocgnapekejmlbnfhjkbkp?authuser=0'; // Το link για review στο Chrome Web Store.
const APP_MARKETPLACE_REVIEW_URL_COMPUTER = window.desktopPlatform
	? 'https://apps.microsoft.com/detail/9P7015R6PRW9'
	: APP_MARKETPLACE_REVIEW_URL;
const MSG_MANAGER_REVIEW_PROMPT_FIRST_THRESHOLD = 2;
const MSG_MANAGER_REVIEW_PROMPT_SECOND_THRESHOLD = 5;
const MSG_MANAGER_REVIEW_PROMPT_THIRD_THRESHOLD = 10;
const MSG_MANAGER_REVIEW_PROMPT_FOURTH_THRESHOLD = 30;

document.addEventListener('DOMContentLoaded', () => {
	const screen = document.getElementById('trial-license-screen');
	const closeButton = document.getElementById('close-trial-license');
	screen.querySelector('[data-usage-purchase-link]').href = APP_MARKETPLACE_PURCHASE_URL;
	closeButton.addEventListener('click', () => { screen.hidden = true; });
	screen.addEventListener('keydown', event => {
		if (event.key === 'Escape') closeButton.click();
	});
	document.addEventListener('click', event => {
		if (!event.target.closest('#trial-license-screen [data-usage-submit-license], .erh-message .trial-settings-link')) return;
		event.preventDefault();
		closeButton.click();
		if (!document.getElementById('settingsdiv').classList.contains('open')) {
			document.getElementById('settings-button').click();
		}
		document.getElementById('license-key-input').focus();
	});
	document.addEventListener('license-status-changed', event => {
		if (event.detail.licensed) screen.hidden = true;
	});
	setInterval(refreshActiveLicenseIfNeeded, trialDayMs);
	navigator.locks.request(trialStorageKey, async () => {
		const raw = String(await getStorageData(trialStorageKey) || '').trimEnd();
		if (parseMsgManagerTextRecord(raw).trialStartedAt != null) return;
		const startedAt = Date.now();
		await setStorageData(trialStorageKey, (raw ? raw + '\n' : '') + 'trialStartedAt=' + startedAt);
		updateTrialStatus(startedAt);
	}).catch(error => trigger_error(error));
}, { once: true });


/*
// Test folder access screen. Preview buttons close the sample without changing permissions.
window.addEventListener('load', async () => {
	await window.folderAccessRecoveryPromise;
	setTimeout(() => {
		const preview = document.getElementById('folder-access-screen').cloneNode(true);
		preview.id = 'folder-access-preview';
		for (const element of preview.querySelectorAll('[id]')) {
			element.removeAttribute('id');
		}
		for (const button of preview.querySelectorAll('button, a')) {
			button.addEventListener('click', event => {
				event.preventDefault();
				preview.remove();
			});
		}
		preview.style.display = 'block';
		document.body.appendChild(preview);
	}, 2000);
}, { once: true });
*/
