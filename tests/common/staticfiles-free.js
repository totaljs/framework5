/* eslint-disable */

// A streamed response (a static file, $.file(), $.stream()) releases its controller when it ends:
// - the controller stayed in the pending requests until the timeout check (every 5 seconds), so the memory grew with the traffic
// - a HEAD request opened the file and never closed it (the process ran out of file descriptors)
// - a closed connection during a download left an open file
// FileStorage ($.filefs()): the file is opened once, HEAD doesn't read the content, the size is sent

require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const PORT = 8517;
const Fs = require('fs');
const Http = require('http');
const Path = require('path');

const PUBLIC = Path.join(__dirname, 'public');
const HASPUBLIC = Fs.existsSync(PUBLIC);
const TMP = Path.join(__dirname, 'tmp');
const HASTMP = Fs.existsSync(TMP);
const FILE = Path.join(PUBLIC, 'free-test.txt');
const BIG = Path.join(PUBLIC, 'free-big.txt');
const Zlib = require('zlib');
const Os = require('os');
const STORAGE = Path.join(Os.tmpdir(), 'total5-freetest-' + process.pid);
const CONTENT = Buffer.from(Array.from({ length: 10000 }, (_, i) => String.fromCharCode(97 + (i % 26))).join(''));

function cleanup() {
	for (let path of [FILE, BIG, STORAGE]) {
		try {
			Fs.rmSync(path, { recursive: true, force: true });
		} catch (e) {}
	}
	for (let item of [[HASPUBLIC, PUBLIC], [HASTMP, TMP]]) {
		if (!item[0]) {
			try {
				Fs.rmSync(item[1], { recursive: true, force: true });
			} catch (e) {}
		}
	}
}

Fs.mkdirSync(PUBLIC, { recursive: true });
Fs.writeFileSync(FILE, 'Total.js v5 static file. '.repeat(400));
Fs.writeFileSync(BIG, Buffer.alloc(1024 * 1024 * 8, 'a'));

process.on('exit', cleanup);

CONF.$imprint = false;

ROUTE('GET /file/', $ => $.file(FILE));
ROUTE('GET /stream/', $ => $.stream('text/plain', Fs.createReadStream(FILE)));
ROUTE('FILE /storage/*.*', function($) {
	var name = $.split[1];
	$.filefs('freetest', name.substring(0, name.lastIndexOf('.')));
});

F.run({ port: PORT, release: true, watcher: false });

function request(method, path, agent, headers) {
	return new Promise(function(resolve) {
		var req = Http.request({ host: '127.0.0.1', port: PORT, path: path, method: method, agent: agent, headers: headers }, function(res) {
			var chunks = [];
			res.on('data', chunk => chunks.push(chunk));
			res.on('end', function() {
				var body = Buffer.concat(chunks);
				resolve({ status: res.statusCode, size: body.length, headers: res.headers, body: body });
			});
		});
		req.on('error', err => resolve({ status: 0, size: 0, headers: {}, error: err.message }));
		// An incomplete response (fewer bytes than "content-length") never ends
		req.setTimeout(3000, () => req.destroy(new Error('Timeout')));
		req.end();
	});
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const info = res => res.status + ' ' + res.size + ' ' + JSON.stringify(res.headers);

// Closes the connection after the first received data
function abort(path) {
	return new Promise(function(resolve) {
		var req = Http.get({ host: '127.0.0.1', port: PORT, path: path }, function(res) {
			res.once('data', function() {
				req.destroy();
				resolve();
			});
		});
		req.on('error', NOOP);
	});
}

// A count of open file descriptors of this process (macOS, Linux)
function descriptors() {
	try {
		return Fs.readdirSync('/dev/fd').length;
	} catch (e) {
		return -1;
	}
}

async function batch(method, path, count, headers) {
	var agent = new Http.Agent({ keepAlive: true, maxSockets: 20 });
	var output = await Promise.all(Array.from({ length: count }, () => request(method, path, agent, headers)));
	agent.destroy();
	await wait(200);
	return output;
}

ON('ready', function() {

	Test.push('Streamed responses', async function(next) {

		try {

			// Routes are prepared for searching after the start of the server
			await wait(1000);

			var output = await batch('GET', '/free-test.txt', 200);
			var length = F.temporary.pending.length;
			Test.print('A static file leaves the pending requests', output.every(m => m.status === 200 && m.size === 10000) && length === 0 ? null : 'pending: ' + length + ', ' + JSON.stringify(output[0]));

			output = await batch('GET', '/free-test.txt', 100, { range: 'bytes=0-99' });
			length = F.temporary.pending.length;
			Test.print('A part of a static file (range) leaves the pending requests', output.every(m => m.status === 206 && m.size === 100) && length === 0 ? null : 'pending: ' + length + ', ' + JSON.stringify(output[0]));

			// The last byte has the index "size - 1"
			var last = await request('GET', '/free-test.txt', null, { range: 'bytes=9000-10000' });
			Test.print('A range to the end of a static file', last.status === 206 && last.headers['content-length'] === '1000' && last.headers['content-range'] === 'bytes 9000-9999/10000' && last.size === 1000 ? null : info(last));

			// The range starts behind the end of the file
			last = await request('GET', '/free-test.txt', null, { range: 'bytes=20000-' });
			var last2 = await request('GET', '/free-test.txt', null, { range: 'bytes=10000-10010' });
			var last3 = await request('HEAD', '/free-test.txt', null, { range: 'bytes=20000-' });
			Test.print('A range behind the end of a static file (416)', last.status === 416 && last.headers['content-range'] === 'bytes */10000' && !last.headers.etag && last2.status === 416 && last3.status === 416 && last3.size === 0 && F.temporary.pending.length === 0 ? null : info(last) + ' | ' + info(last2) + ' | ' + info(last3));

			last = await request('GET', '/free-test.txt', null, { range: 'bytes=9999-' });
			Test.print('A range with the last byte of a static file', last.status === 206 && last.size === 1 && last.headers['content-range'] === 'bytes 9999-9999/10000' ? null : info(last));

			output = await batch('GET', '/file/', 100);
			length = F.temporary.pending.length;
			Test.print('$.file() leaves the pending requests', output.every(m => m.status === 200 && m.size === 10000) && length === 0 ? null : 'pending: ' + length + ', ' + JSON.stringify(output[0]));

			output = await batch('GET', '/stream/', 100);
			length = F.temporary.pending.length;
			Test.print('$.stream() leaves the pending requests', output.every(m => m.status === 200 && m.size === 10000) && length === 0 ? null : 'pending: ' + length + ', ' + JSON.stringify(output[0]));

			// HEAD: the file can't stay opened
			var before = descriptors();
			output = await batch('HEAD', '/free-test.txt', 100);
			var output2 = await batch('HEAD', '/free-test.txt', 50, { range: 'bytes=0-99' });
			var after = descriptors();
			length = F.temporary.pending.length;
			Test.print('HEAD of a static file leaves the pending requests', output.every(m => m.status === 200 && m.size === 0) && output2.every(m => m.status === 206 && m.size === 0) && length === 0 ? null : 'pending: ' + length + ', ' + JSON.stringify([output[0], output2[0]]));
			Test.print('HEAD of a static file doesn\'t leave opened files' + (before === -1 ? ' (skipped)' : ''), before === -1 || after - before < 10 ? null : 'opened descriptors: ' + before + ' --> ' + after);

			// A closed connection during a download
			before = descriptors();

			for (let i = 0; i < 20; i++)
				await abort('/free-big.txt');

			await wait(500);
			after = descriptors();
			length = F.temporary.pending.length;
			Test.print('A closed connection during a download leaves the pending requests', length === 0 ? null : 'pending: ' + length);
			Test.print('A closed connection during a download closes the file' + (before === -1 ? ' (skipped)' : ''), before === -1 || after - before < 5 ? null : 'opened descriptors: ' + before + ' --> ' + after);

			var res = await request('GET', '/free-test.txt');
			Test.print('The file is served after all', res.status === 200 && res.size === 10000 ? null : info(res));

		} catch (e) {
			Test.print('Streamed responses', e + '');
		}

		next();
	});

	Test.push('Ranges', async function(next) {

		try {

			// header, size, limit, expected (beg-end, false: 416, null: the header is ignored)
			var items = [
				['bytes=0-99', 10000, 0, '0-99'],
				['bytes=0-0', 10000, 0, '0-0'],
				['bytes=9999-9999', 10000, 0, '9999-9999'],
				['bytes=9000-10000', 10000, 0, '9000-9999'],
				['bytes=9000-99999', 10000, 0, '9000-9999'],
				['bytes=100-', 10000, 0, '100-9999'],
				['bytes=100-', 10000, 500, '100-600'],
				['bytes=9900-', 10000, 500, '9900-9999'],
				['bytes=-500', 10000, 0, '9500-9999'],
				['bytes=-500', 10000, 100, '9500-9999'],
				['bytes=-99999', 10000, 0, '0-9999'],
				['bytes=-0', 10000, 0, false],
				['bytes=-500', 0, 0, false],
				['bytes=10000-', 10000, 0, false],
				['bytes=20000-30000', 10000, 0, false],
				['bytes=500-100', 10000, 0, null],
				['bytes=0-10,20-30', 10000, 0, null],
				['bytes=-', 10000, 0, null],
				['bytes=abc-10', 10000, 0, null],
				['bytes=1e2-200', 10000, 0, null],
				['bytes=10', 10000, 0, null],
				['items=0-10', 10000, 0, null],
				['', 10000, 0, null]
			];

			var errors = [];

			for (let item of items) {
				let range = F.TUtils.httprange(item[0], item[1], item[2]);
				let value = range ? (range.beg + '-' + range.end) : range;
				if (value !== item[3])
					errors.push(item[0] + ' --> ' + value + ' (expected: ' + item[3] + ')');
			}

			Test.print('Parsing of ranges', errors.length ? errors.join(', ') : null);

			var text = Fs.readFileSync(FILE);

			for (let url of ['/free-test.txt', '/storage/small.bin']) {

				let name = url === '/free-test.txt' ? 'A static file' : 'FileStorage';
				let content = url === '/free-test.txt' ? text : CONTENT;

				if (url === '/storage/small.bin') {
					FILESTORAGE('freetest').storage(STORAGE);
					await FILESTORAGE('freetest').save('small', 'small.bin', CONTENT);
				}

				let res = await request('GET', url, null, { range: 'bytes=-500' });
				Test.print(name + ': the last bytes', res.status === 206 && res.headers['content-range'] === 'bytes 9500-9999/10000' && res.body.equals(content.subarray(9500)) ? null : info(res));

				res = await request('GET', url, null, { range: 'bytes=0-0' });
				Test.print(name + ': one byte', res.status === 206 && res.headers['content-range'] === 'bytes 0-0/10000' && res.headers['content-length'] === '1' && res.body.equals(content.subarray(0, 1)) ? null : info(res));

				res = await request('GET', url, null, { range: 'bytes=0-10,20-30' });
				let res2 = await request('GET', url, null, { range: 'bytes=500-100' });
				Test.print(name + ': an invalid range sends the whole file', res.status === 200 && res.body.equals(content) && !res.headers['content-range'] && res2.status === 200 && res2.body.equals(content) ? null : info(res) + ' | ' + info(res2));

				res = await request('GET', url, null, { range: 'bytes=-0' });
				Test.print(name + ': no bytes (416)', res.status === 416 ? null : info(res));
			}

			Test.print('No pending requests', F.temporary.pending.length === 0 ? null : 'pending: ' + F.temporary.pending.length);

		} catch (e) {
			Test.print('Ranges', e + '');
		}

		next();
	});

	Test.push('FileStorage', async function(next) {

		try {

			var storage = FILESTORAGE('freetest');
			var text = Buffer.from('Total.js v5 file. '.repeat(600));

			storage.storage(STORAGE);

			await storage.save('small', 'small.bin', CONTENT);
			await storage.save('text', 'text.txt', text);
			await storage.save('big', 'big.bin', Buffer.alloc(1024 * 1024 * 8, 'b'));

			var before = descriptors();
			var output = await batch('GET', '/storage/small.bin', 100);
			var res = output[0];
			Test.print('A file is sent with its size', output.every(m => m.status === 200 && m.body.equals(CONTENT)) && res.headers['content-length'] === '10000' && res.headers['accept-ranges'] === 'bytes' && !res.headers['transfer-encoding'] && F.temporary.pending.length === 0 ? null : 'pending: ' + F.temporary.pending.length + ', ' + info(res));

			res = await request('GET', '/storage/text.txt', null, { 'accept-encoding': 'gzip' });
			Test.print('A compressed file is sent without its size', res.status === 200 && res.headers['content-encoding'] === 'gzip' && !res.headers['content-length'] && Zlib.gunzipSync(res.body).equals(text) ? null : info(res));

			output = await batch('HEAD', '/storage/small.bin', 100);
			res = output[0];
			Test.print('HEAD returns only headers', output.every(m => m.status === 200 && m.size === 0) && res.headers['content-length'] === '10000' && res.headers['content-type'] === 'application/octet-stream' && F.temporary.pending.length === 0 ? null : info(res));

			output = await batch('GET', '/storage/small.bin', 50, { range: 'bytes=100-199' });
			res = output[0];
			Test.print('A part of a file (range)', output.every(m => m.status === 206 && m.body.equals(CONTENT.subarray(100, 200))) && res.headers['content-range'] === 'bytes 100-199/10000' && F.temporary.pending.length === 0 ? null : info(res));

			// The last byte has the index "size - 1"
			res = await request('GET', '/storage/small.bin', null, { range: 'bytes=9000-10000' });
			Test.print('A range to the end of a file', res.status === 206 && res.headers['content-length'] === '1000' && res.headers['content-range'] === 'bytes 9000-9999/10000' && res.body.equals(CONTENT.subarray(9000)) ? null : info(res));

			// The range starts behind the end of the file
			res = await request('GET', '/storage/small.bin', null, { range: 'bytes=20000-' });
			var res2 = await request('GET', '/storage/small.bin', null, { range: 'bytes=10000-10010' });
			Test.print('A range behind the end of a file (416)', res.status === 416 && res.headers['content-range'] === 'bytes */10000' && res2.status === 416 && F.temporary.pending.length === 0 ? null : info(res) + ' | ' + info(res2));

			res = await request('HEAD', '/storage/small.bin', null, { range: 'bytes=0-99' });
			Test.print('HEAD with a range', res.status === 206 && res.size === 0 && res.headers['content-length'] === '100' ? null : info(res));

			res = await request('GET', '/storage/small.bin');
			res = await request('GET', '/storage/small.bin', null, { 'if-modified-since': res.headers['last-modified'] });
			Test.print('A not modified file', res.status === 304 && res.size === 0 ? null : info(res));

			res = await request('GET', '/storage/missing.bin');
			Test.print('A missing file', res.status === 404 ? null : info(res));

			for (let i = 0; i < 20; i++)
				await abort('/storage/big.bin');

			await wait(500);

			var after = descriptors();
			var length = F.temporary.pending.length;
			Test.print('No opened files and no pending requests' + (before === -1 ? ' (skipped)' : ''), (before === -1 || after - before < 5) && length === 0 ? null : 'opened descriptors: ' + before + ' --> ' + after + ', pending: ' + length);

			var buffer = await storage.readbuffer('small');
			Test.print('The storage reads the file after all', buffer && buffer.equals(CONTENT) ? null : 'Unexpected content');

		} catch (e) {
			Test.print('FileStorage', e + '');
		}

		next();
	});

	Test.run();
});
