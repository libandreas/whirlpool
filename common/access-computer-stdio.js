// HTTP stdio transport. The public stream API is shared by the existing callers.
function createHostStdioTransport() {
	return {
		start(options = {}) {
			const id = String(options.id || crypto.randomUUID());
			const stream = new EventTarget();
			const controller = new AbortController();
			const stdoutDecoder = new TextDecoder();
			const stderrDecoder = new TextDecoder();
			let finished = false;
			let resolveReady;
			let rejectReady;
			const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
			// Startup errors are delivered through onError even when no stdin operation is queued.
			ready.catch(() => {});
			let writes = ready;
			let stdinEnded = options.closeStdin === true;
			stream.id = id;
			stream.isOpen = false;
			stream.isStopping = false;

			const emit = (name, detail) => stream.dispatchEvent(new CustomEvent(name, { detail }));
			const output = (name, text) => {
				if (!text) return;
				emit(name, text);
				emit('output', { stream: name, chunk: text });
			};
			const close = detail => {
				if (finished) return;
				output('stdout', stdoutDecoder.decode());
				output('stderr', stderrDecoder.decode());
				finished = true;
				stream.isOpen = false;
				stream.isStopping = true;
				rejectReady(new Error('Stdio stream closed before opening.'));
				emit('close', detail);
			};
			const fail = error => {
				if (finished) return;
				const connectionDown = ['TypeError', 'NetworkError', 'TimeoutError'].includes(error.name);
				const failure = error;
				failure.connectionLost = connectionDown;
				if (connectionDown) {
					failure.notificationShown = true;
					console.error(`[Host stdio] connection-failed | endpoint=${APP_HOST_ORIGIN} | error=${error.message}`);
					const showConnectionError = () => {
						trigger_error(failure);
					};
					if (document.readyState === 'complete') showConnectionError();
					else window.addEventListener('load', showConnectionError, { once: true });
				}
				rejectReady(failure);
				emit('error', failure);
				controller.abort();
				close({ id, code: null, signal: 'connection-error' });
			};
			const request = async (operation, data) => {
				const response = await fetch(`${APP_HOST_ORIGIN}/stdio/${operation}`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					credentials: 'omit',
					signal: controller.signal,
					body: JSON.stringify({ ...data, id })
				});
				if (!response.ok) {
					const result = await response.json();
					throw new Error(result.error || 'Stdio request failed.');
				}
				return response;
			};
			const write = (text, end) => {
				if (finished || stream.isStopping || stdinEnded) {
					queueMicrotask(() => { if (!finished) emit('error', new Error('Stdio input is closed.')); });
					return;
				}
				if (end) stdinEnded = true;
				writes = writes.then(async () => {
					if (finished || stream.isStopping) return;
					const response = await request('write', { text: String(text || ''), end });
					await response.json();
				});
				writes.catch(error => {
					// Stopping the process can interrupt an outstanding stdin write.
					if (!stream.isStopping) fail(error);
				});
			};
			stream.write = text => write(text, false);
			stream.end = (text = '') => write(text, true);
			stream.stop = () => {
				if (finished || stream.isStopping) return;
				stream.isStopping = true;
				// Stop must not wait for a blocked stdin write.
				void ready.then(async () => {
					if (finished) return;
					const response = await request('stop', {});
					await response.json();
				}).catch(fail);
			};
			stream.onOpen = handler => stream.addEventListener('open', event => handler(event.detail));
			stream.onStatus = handler => stream.addEventListener('status', event => handler(event.detail));
			stream.onStdout = handler => stream.addEventListener('stdout', event => handler(event.detail));
			stream.onStderr = handler => stream.addEventListener('stderr', event => handler(event.detail));
			stream.onOutput = handler => stream.addEventListener('output', event => handler(event.detail));
			stream.onError = handler => stream.addEventListener('error', event => handler(event.detail));
			stream.onClose = handler => stream.addEventListener('close', event => handler(event.detail));

			void (async () => {
				const response = await request('start', options);
				const reader = response.body.getReader();
				const decoder = new TextDecoder();
				const header = new Uint8Array(5);
				let headerBytes = 0;
				let payload = null;
				let payloadBytes = 0;
				let closed = false;
				try {
					while (true) {
						const { value, done } = await reader.read();
						if (done) break;
						let offset = 0;
						while (offset < value.length) {
							if (closed) throw new Error('Stdio data received after close.');
							if (headerBytes < 5) {
								const count = Math.min(5 - headerBytes, value.length - offset);
								header.set(value.subarray(offset, offset + count), headerBytes);
								headerBytes += count;
								offset += count;
								if (headerBytes < 5) continue;
								const length = new DataView(header.buffer).getUint32(1, false);
								if (header[0] > 2 || !length || length > 1048576) throw new Error('Invalid stdio frame.');
								payload = new Uint8Array(length);
								payloadBytes = 0;
							}
							const count = Math.min(payload.length - payloadBytes, value.length - offset);
							payload.set(value.subarray(offset, offset + count), payloadBytes);
							payloadBytes += count;
							offset += count;
							if (payloadBytes !== payload.length) continue;
							if (header[0] === 1) output('stdout', stdoutDecoder.decode(payload, { stream: true }));
							else if (header[0] === 2) output('stderr', stderrDecoder.decode(payload, { stream: true }));
							else {
								const message = JSON.parse(decoder.decode(payload));
								const data = message.data;
								if (data.id !== id) throw new Error('Stdio stream mismatch.');
								if (message.type === 'host-stdio-open') {
									stream.isOpen = true;
									resolveReady();
									emit('open', data);
								} else if (message.type === 'host-stdio-status') emit('status', data);
								else if (message.type === 'host-stdio-error') {
									throw new Error(data.error);
								} else if (message.type === 'host-stdio-close') {
									closed = true;
									close(data);
								}
							}
							headerBytes = 0;
							payload = null;
						}
					}
					if (!closed || headerBytes) throw new DOMException('The stdio connection was interrupted.', 'NetworkError');
				} finally {
					await reader.cancel();
					reader.releaseLock();
				}
			})().catch(fail);
			return stream;
		}
	};
}

window.hostStdio = createHostStdioTransport();
