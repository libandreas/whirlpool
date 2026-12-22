const demo = document.querySelector('.demo');
const customerDemo = demo.dataset.demo === 'customers';
const searchTerm = customerDemo ? 'Παπαδόπουλος ΑΕ' : 'ασφάλιση';
const folderName = customerDemo ? 'Αρχεία πελατών' : 'Ασφαλιστικά έγγραφα';
const searchEndsAt = 15.65;
const firstClickAt = searchEndsAt + 1;
const secondClickAt = firstClickAt + 1.2 + 1;
const completeAt = secondClickAt + 1.5;
const dragStartsAt = completeAt + (customerDemo ? 7.5 : 4.5);
const dropAt = dragStartsAt + 2;
const duration = (dropAt + 2) * 1000;
const picker = document.querySelector(customerDemo ? '.gmail-consent' : '.folder-dialog');
const folder = document.querySelector(customerDemo ? '#gmail-connect' : '#chosen-folder');
const access = document.querySelector('#access-folder');
const select = document.querySelector('#select-folder');
const search = document.querySelector('#search-button');
const query = document.querySelector('.query');
const searchIcon = document.querySelector('.search-icon');
const collection = document.querySelector('.collection');
const list = document.querySelector('.file-list');
const status = document.querySelector('.status');
const cursor = document.querySelector('.cursor');
const documentViews = [...document.querySelectorAll('.document')];
const documentScrolls = [...document.querySelectorAll('.document-scroll')];
const firstMatch = document.querySelector(customerDemo ? '#match-customer' : '#match-insurance');
const secondMatch = document.querySelector(customerDemo ? '#match-customer-scan' : '#match-coverage');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const files = customerDemo ? [
	['Σύμβαση υπηρεσιών.pdf', [['Παπαδόπουλος ΑΕ', 3], ['2048', 2]]],
	['Απόδειξη πληρωμής.pdf', [['Παπαδόπουλος ΑΕ', 1], ['INV-2026-0142', 1]]],
	['paraggelia_agoras.pdf', [['Παπαδόπουλος', 2], ['2048', 1]]],
	['Δελτίο αποστολής.pdf', [['Παπαδόπουλος ΑΕ', 1]]],
	['apodeixi_084_scan.pdf', [['Παπαδόπουλος', 1], ['2048', 1]]],
	['Σύμβαση συντήρησης.pdf', [['Παπαδόπουλος ΑΕ', 4]]],
	['Στοιχεία επικοινωνίας πελάτη.pdf', [['Παπαδόπουλος ΑΕ', 2]]],
	['pelates_2026.xlsx', [['Παπαδόπουλος', 1]]],
	['Καρτέλα πελάτη.pdf', [['Παπαδόπουλος ΑΕ', 1], ['2048', 2]]],
	['timologio_0142_scan.pdf', [['Παπαδόπουλος ΑΕ', 1], ['INV-2026-0142', 2]]]
] : [
	['Τιμολόγιο-2026.pdf', [['ασφάλιστρα', 2]]],
	['Δήλωση ζημιάς.pdf', [['αποζημίωση', 4], ['ασφάλιση', 1]]],
	['logariasmos_revmatos.pdf', [['πληρωμή', 2]]],
	['misthotirio.pdf', [['κάλυψη', 1], ['απαλλαγή', 2]]],
	['Σαρωμένη απόδειξη.pdf', [['ασφάλιστρα', 1]]],
	['timologio_promithefti.pdf', [['πληρωμή', 3]]],
	['Όροι ασφαλιστηρίου.pdf', [['συμβόλαιο', 5], ['κάλυψη', 3]]],
	['Οδηγός αποζημίωσης.pdf', [['αποζημίωση', 4], ['ασφάλιση', 2]]],
	['Ασφαλιστήριο κατοικίας.pdf', [['ασφάλιση', 3], ['συμβόλαιο', 6], ['κάλυψη', 4]]],
	['asfalistirio_scan.pdf', [['κάλυψη', 3], ['απαλλαγή', 2], ['εξαιρέσεις', 1]]]
];
for (const [name, terms] of files) {
	const file = document.createElement('div');
	file.className = 'file';
	const title = document.createElement('div');
	title.className = 'file-title';
	for (const value of ['✓', name, customerDemo ? '⬇️' : '📁']) {
		const span = document.createElement('span');
		span.textContent = value;
		if (value === '⬇️') span.title = 'Λήψη';
		title.append(span);
	}
	const keywords = document.createElement('div');
	keywords.className = 'keywords';
	for (const [term] of terms) {
		const keyword = document.createElement('span');
		keyword.className = 'keyword';
		keyword.dataset.term = term;
		keyword.append(document.createTextNode(term));
		keywords.append(keyword);
	}
	file.append(title, keywords);
	list.append(file);
}
const entries = [...list.children];
const viewer = document.querySelector('.viewer');
const destination = document.createElement('section');
destination.className = 'transfer-destination ' + (customerDemo ? 'hubspot-demo' : 'gmail-demo');
destination.hidden = true;
destination.innerHTML = customerDemo
	? '<header class="hubspot-top"><strong>HubSp<span>o</span>t</strong><span>⌕　⚙　●</span></header><div class="hubspot-shell"><nav class="hubspot-rail">⌂<b>▦</b>♧<span>▤</span>▥</nav><div class="destination-body"><div class="crm-breadcrumb">‹ Εταιρείες</div><div class="destination-contact"><span class="company-avatar">▦</span><strong>Παπαδόπουλος ΑΕ</strong><small>2048 · Πελάτης</small></div><div class="crm-actions">✎　✉　☎　＋</div><div class="crm-tabs"><strong>Επισκόπηση</strong><span>Δραστηριότητες</span></div><section class="crm-attachments"><h3>⌄ Συνημμένα <span>＋</span></h3><div class="attachment-drop">Σύρετε το αρχείο εδώ</div><div class="attached-file" hidden></div></section></div></div>'
	: '<header class="gmail-top"><span>☰</span><strong><svg viewBox="0 0 24 18" aria-hidden="true"><path d="M2 16V3l10 7 10-7v13" fill="none" stroke="#4285f4" stroke-width="4"/><path d="M2 16V3" stroke="#34a853" stroke-width="4"/><path d="M22 16V3" stroke="#fbbc04" stroke-width="4"/><path d="m2 3 10 7 10-7" fill="none" stroke="#ea4335" stroke-width="4"/></svg>Gmail</strong><span class="gmail-search">⌕ Αναζήτηση</span><span>⚙</span></header><div class="gmail-shell"><nav class="gmail-rail"><b>✎</b><span>▣</span><span>☆</span><span>➤</span><span>▤</span></nav><section class="gmail-compose"><header class="gmail-compose-title"><strong>Νέο μήνυμα</strong><span>−　⤢　×</span></header><div class="destination-body"><div class="email-field"><span>Προς</span> client@example.com <small>Κοιν. Κρυφ.</small></div><div class="email-field">Ασφαλιστήριο κατοικίας</div><p>Σας επισυνάπτω το ασφαλιστήριό σας.</p><div class="attachment-drop">Αποθέστε αρχεία εδώ</div><div class="attached-file" hidden></div><footer class="gmail-compose-actions"><span class="send-email">Αποστολή　▾</span><span> A　♧　↗　☺　▧</span><span>⋮　♜</span></footer></div></section></div>';
viewer.append(destination);
const dropZone = destination.querySelector('.attachment-drop');
const attachment = destination.querySelector('.attached-file');
const draggedFile = document.createElement('div');
draggedFile.className = 'dragged-file';
draggedFile.hidden = true;
demo.append(draggedFile);
const transferEntry = customerDemo ? entries.at(-1) : entries.at(-2);
const folderIcon = transferEntry.querySelector('.file-title > :last-child');
let dragHandle;
const attachmentName = files[customerDemo ? files.length - 1 : files.length - 2][0];
{
	const explorerFolder = customerDemo ? 'Λήψεις' : folderName;
	const explorer = document.createElement('section');
	explorer.className = 'demo-explorer';
	explorer.innerHTML = '<header><strong>📁　' + folderName + '</strong><span>Εξερεύνηση αρχείων</span><span aria-hidden="true">−　　 □　　 ×</span></header><div class="explorer-location"><span aria-hidden="true">←　 →　 ↑</span><span class="explorer-address">📁　›　' + folderName + '</span></div><div class="explorer-column"><span>Όνομα　⌃</span><span>Τύπος</span></div>';
	explorer.querySelector('header strong').textContent = '📁　' + explorerFolder;
	explorer.querySelector('.explorer-address').textContent = '📁　›　' + explorerFolder;
	for (const [name] of customerDemo ? files.slice(-4) : files) {
		const row = document.createElement('div');
		row.className = 'explorer-file';
		const filename = document.createElement('span');
		filename.textContent = name;
		const type = document.createElement('small');
		type.textContent = 'Έγγραφο PDF';
		if (name.endsWith('.xlsx')) type.textContent = 'Φύλλο Excel';
		if (name.endsWith('.xlsx')) row.classList.add('spreadsheet');
		row.append(filename, type);
		explorer.append(row);
		if (name === attachmentName) {
			row.classList.add('selected');
			dragHandle = row;
			draggedFile.append(row.cloneNode(true));
		}
	}
	document.querySelector('.workspace').append(explorer);
}
attachment.textContent = '📎 ' + attachmentName;
const downloadNotice = document.createElement('aside');
if (customerDemo) {
	downloadNotice.className = 'download-notice';
	downloadNotice.hidden = true;
	downloadNotice.textContent = '⬇️　Λήψεις · ' + attachmentName;
	demo.append(downloadNotice);
}
const keywordGroups = [...list.querySelectorAll('.keywords')];
const firstKeyword = customerDemo
	? entries.at(-2).querySelector('[data-term="Παπαδόπουλος ΑΕ"]')
	: entries.at(-2).querySelector('[data-term="ασφάλιση"]');
const secondKeyword = customerDemo
	? entries.at(-1).querySelector('[data-term="Παπαδόπουλος ΑΕ"]')
	: entries.at(-1).querySelector('[data-term="κάλυψη"]');
const playbackStart = customerDemo ? 2000 : 0;
let elapsed = playbackStart;
let lastTime = null;
let frame = 0;
let visible = false;
let collectionTime = 0;

function progress(time, start, end) {
	const value = Math.min(1, Math.max(0, (time - start) / (end - start)));
	return value * value * (3 - 2 * value);
}

let pointerX = 0, pointerY = 0, pointerTime = -1;
function movePointer(x, y, time) {
	if (pointerTime < 0) {
		pointerX = x + window.innerWidth * .12;
		pointerY = y + window.innerHeight * .12;
		pointerTime = time - 1 / 60;
	}
	if (time < pointerTime) pointerTime = time - 1 / 60;
	const step = 1 - Math.exp(-5 * Math.max(0, time - pointerTime));
	pointerX += (x - pointerX) * step;
	pointerY += (y - pointerY) * step;
	pointerTime = time;
	cursor.style.left = pointerX + 'px';
	cursor.style.top = pointerY + 'px';
}

function render(time) {
	const loaded = time >= 5.5;
	const localFilesVisible = customerDemo && !loaded;
	if (customerDemo) {
		demo.classList.toggle('local-files', localFilesVisible);
		collection.querySelector('.revoke').textContent = localFilesVisible ? 'Καθαρισμός' : 'Ανάκληση';
	}
	const results = time >= 11.6;
	const opened = time >= firstClickAt;
	const second = time >= secondClickAt;
	const transferring = time >= completeAt + 2;
	const explorerOpen = time >= completeAt + (customerDemo ? 5.9 : 2.7);
	const downloading = customerDemo && time >= completeAt + 2.7 && !explorerOpen;
	const percent = Math.round(100 * progress(time, completeAt + 2.7, completeAt + 5.5));
	if (customerDemo) folderIcon.textContent = downloading ? percent + '%' : '⬇️';
	downloadNotice.hidden = !downloading;
	if (downloading) downloadNotice.style.setProperty('--download-progress', percent + '%');
	demo.classList.toggle('explorer-open', explorerOpen);
	const dragging = time >= dragStartsAt && time < dropAt;
	const attached = time >= dropAt;
	destination.hidden = customerDemo ? !explorerOpen : !transferring;
	draggedFile.hidden = !dragging;
	dropZone.hidden = attached;
	dropZone.classList.toggle('drag-over', dragging);
	attachment.hidden = !attached;
	const searching = time >= 11 && time < searchEndsAt;
	searchIcon.textContent = searching ? '⌛' : '🔍';
	searchIcon.classList.toggle('is-searching', searching);
	picker.hidden = time < 2 || loaded;
	if (customerDemo) {
		folder.parentElement.hidden = time >= 2;
		document.querySelector('.menu-toggle').textContent = time < 2 ? '×' : '☰';
	}
	folder.classList.toggle('selected', time >= 3.7);
	if (!customerDemo) document.querySelector('.folder-name').textContent = time >= 3.7 ? folderName : '';
	document.querySelector('.welcome').hidden = loaded || localFilesVisible;
	collection.hidden = !loaded && !localFilesVisible;
	document.querySelector('.score').hidden = !results && !localFilesVisible;
	demo.classList.toggle('typing', time >= 9);
	query.textContent = time < 9 ? 'Αναζήτηση εγγράφων' : searchTerm.slice(0, Math.ceil(progress(time, 9, 10.4) * searchTerm.length));
	entries.forEach((entry, index) => {
		entry.hidden = !localFilesVisible && time < 5.5 + index * .25;
		keywordGroups[index].hidden = time < 11.6 + index * .45;
	});
	const documentIndex = second ? 1 : 0;
	documentViews.forEach((view, index) => {
		view.hidden = !opened || transferring || index !== documentIndex;
	});
	const showRightPane = customerDemo ? explorerOpen : opened;
	demo.classList.toggle('viewing', showRightPane);
	viewer.hidden = !showRightPane;
	const maxScroll = Math.max(0, collection.scrollHeight - collection.clientHeight);
	const scrollTarget = maxScroll * progress(time, 6, 8.5);
	if (customerDemo && loaded && !reducedMotion.matches && time >= collectionTime) {
		const seconds = Math.min(.1, time - collectionTime);
		collection.scrollTop += (scrollTarget - collection.scrollTop) * (1 - Math.exp(-seconds / .14));
	} else {
		collection.scrollTop = scrollTarget;
	}
	collectionTime = time;
	firstKeyword.classList.toggle('active', opened && !second);
	secondKeyword.classList.toggle('active', second);
	firstMatch.classList.toggle('active', opened && !second);
	secondMatch.classList.toggle('active', second);
	const documentScroll = documentScrolls[documentIndex];
	documentScrolls.forEach((scroll, index) => {
		if (!opened || index !== documentIndex) scroll.scrollTop = 0;
	});
	if (showRightPane && opened && !transferring) {
		const targetMatch = second ? secondMatch : firstMatch;
		const destination = targetMatch.getBoundingClientRect().top - documentScroll.getBoundingClientRect().top + documentScroll.scrollTop - documentScroll.clientHeight * .35;
		documentScroll.scrollTop = destination * (second ? progress(time, secondClickAt, completeAt) : progress(time, firstClickAt, firstClickAt + 1.2));
	}
	demo.classList.toggle('complete', time >= completeAt);
	status.textContent = time >= completeAt ? (customerDemo ? '✓ Βρέθηκε στο σαρωμένο τιμολόγιο' : '✓ Βρέθηκε η λέξη') : opened ? 'Μετάβαση στη λέξη…' : time >= searchEndsAt ? 'Επιλέξτε μια λέξη' : results ? (customerDemo ? 'Αναζήτηση ονομάτων και αριθμών…' : 'Αναζήτηση παρόμοιων λέξεων…') : time >= 11 ? 'Αναζήτηση…' : time >= 8.5 ? '10 αρχεία έτοιμα' : loaded ? 'Φόρτωση εγγράφων…' : 'Επιλέξτε φάκελο για να ξεκινήσετε';
	let target;
	if (customerDemo && time < 8.5) status.textContent = loaded ? 'Φόρτωση συνημμένων Gmail…' : 'Η επεξεργασία ολοκληρώθηκε';
	if (time < 2) {
		target = customerDemo ? folder : access;
	} else if (!customerDemo && time < 4.2) {
		target = folder;
	} else if (time < 5.5) {
		target = select;
	} else if (time < 11.6) {
		target = time < 10.5 ? query : search;
	} else {
		target = time < firstClickAt ? firstKeyword : time < secondClickAt ? secondKeyword : folderIcon;
	}
	cursor.hidden = reducedMotion.matches;
	const bounds = target.getBoundingClientRect();
	if (!transferring && bounds.width) movePointer(bounds.left + bounds.width * .6, bounds.top + bounds.height * .55, time);
	cursor.classList.toggle('pressing', [1.8, 3.7, 5.2, 11.1, firstClickAt, secondClickAt].some(click => time >= click && time < click + .18));
	if (transferring) {
		status.textContent = attached ? '✓ Το αρχείο επισυνάφθηκε' : customerDemo ? 'Σύρετε το αρχείο στο CRM' : 'Σύρετε το αρχείο στο email';
		if (downloading) status.textContent = 'Λήψη · ' + attachmentName + ' · ' + percent + '%';
		const handleBounds = (explorerOpen ? dragHandle : folderIcon).getBoundingClientRect();
		const rowBounds = dragHandle.getBoundingClientRect();
		const dropBounds = dropZone.getBoundingClientRect();
		const travel = progress(time, dragStartsAt, dropAt);
		const x = handleBounds.left + handleBounds.width / 2;
		const y = handleBounds.top + handleBounds.height / 2;
		const left = x + (dropBounds.left + dropBounds.width / 2 - x) * travel;
		const top = y + (dropBounds.top + dropBounds.height / 2 - y) * travel;
		cursor.classList.toggle('pressing', dragging || (time >= completeAt + 2.5 && time < completeAt + 2.7));
		if (attached) {
			movePointer(window.innerWidth * .22, window.innerHeight * .16, time);
		} else {
			movePointer(left, top, time);
		}
		draggedFile.style.width = rowBounds.width + 'px';
		draggedFile.style.left = pointerX - (x - rowBounds.left) + 'px';
		draggedFile.style.top = pointerY - (y - rowBounds.top) + 'px';
	}
}

function animate(time) {
	if (lastTime !== null) {
		const scene = elapsed / 1000;
		// Keep initial pointer travel brisk and allow time to read each new screen.
		const explorerAt = completeAt + (customerDemo ? 5.9 : 2.7);
		let playbackRate = 1;
		if (scene < 2) playbackRate = 4;
		else if (scene < 5.5) playbackRate = 1.75;
		else if (scene >= completeAt && scene < completeAt + 2) playbackRate = 4 / 3;
		else if (scene >= completeAt + 2 && scene < completeAt + 2.7) playbackRate = 4;
		else if (scene >= explorerAt && scene < dragStartsAt) playbackRate = dragStartsAt - explorerAt;
		elapsed = playbackStart + (elapsed - playbackStart + (time - lastTime) * playbackRate) % (duration - playbackStart);
	}
	lastTime = time;
	render(elapsed / 1000);
	frame = requestAnimationFrame(animate);
}

function updatePlayback() {
	cancelAnimationFrame(frame);
	lastTime = null;
	if (reducedMotion.matches) render(dropAt + 1);
	else if (visible && !document.hidden) frame = requestAnimationFrame(animate);
}

new IntersectionObserver(([entry]) => {
	visible = entry.isIntersecting;
	updatePlayback();
}).observe(demo);
document.addEventListener('visibilitychange', updatePlayback);
reducedMotion.addEventListener('change', updatePlayback);
window.addEventListener('resize', () => render(reducedMotion.matches ? 31 : elapsed / 1000));
render(reducedMotion.matches ? 31 : playbackStart / 1000);
