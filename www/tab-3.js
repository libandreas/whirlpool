const APP_HOST_PORT = 3212;
const greekUI = document.documentElement.lang === 'el-GR';
window.folderAccessNamespace = new URL('index.html', location.href).pathname;
window.appVersionManifestUrl = 'https://libandreas.github.io/whirlpool/manifest-3.webmanifest';
document.documentElement.classList.toggle('greek-language', greekUI);
window.folderAccessReadOnly = true; // Ζητάμε μόνο ανάγνωση στους συνδεδεμένους φακέλους.
const MSG_MANAGER_USAGE_LIMIT = 10;
const MSG_MANAGER_RESET = 48 * 60 * 60 * 1000;
const APP_MARKETPLACE_PURCHASE_URL = 'https://andreaspa.gumroad.com/l/whirlpool';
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

function formatAppUsage(remaining, reset) {
	if (greekUI) {
		return `Διαθέσιμες δωρεάν αναζητήσεις: ${remaining} από ${MSG_MANAGER_USAGE_LIMIT}.` +
			(reset ? ` Ανανέωση: ${reset}.` : '');
	}
	return `${remaining} of ${MSG_MANAGER_USAGE_LIMIT} free searches left.` + (reset ? ` Resets ${reset}.` : '');
}

document.addEventListener('DOMContentLoaded', () => {
	const screen = document.getElementById('usage-limit-screen');
	const closeButton = document.getElementById('close-usage-limit-screen');
	closeButton.addEventListener('click', () => { screen.hidden = true; });
	screen.addEventListener('keydown', event => {
		if (event.key === 'Escape') closeButton.click();
	});
	document.addEventListener('click', event => {
		if (!event.target.closest('#usage-limit-screen [data-usage-submit-license]')) return;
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
	setInterval(refreshActiveLicenseIfNeeded, 24 * 60 * 60 * 1000);
}, { once: true });


