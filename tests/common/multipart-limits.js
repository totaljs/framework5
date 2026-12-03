/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Path = require('path');
const Events = require('events');

const PORT = 8499;
const BOUNDARY = '----WebKitFormBoundary7MA4YWxkTrZu0gW';
const MB = 1024 * 1024;

// Uploaded files are stored in the "tmp" directory
const TMP = Path.join(__dirname, 'tmp');
const HASTMP = Fs.existsSync(TMP);

CONF.$imprint = false;

function cleanup() {
	if (!HASTMP) {
		try {
			Fs.rmSync(TMP, { recursive: true, force: true });
		} catch (e) {}
	}
}

process.on('exit', cleanup);

function build(filesize) {

	var file = Buffer.alloc(filesize);

	for (let i = 0; i < filesize; i++)
		file[i] = (i * 31 + 7) % 256;

	// Bytes similar to the delimiter inside the file
	Buffer.from('\r\n--\r\n----WebKit\r\n').copy(file, 100);

	var parts = [];
	parts.push(Buffer.from('--' + BOUNDARY + '\r\nContent-Disposition: form-data; name="first"\r\n\r\nhello world\r\n'));
	parts.push(Buffer.from('--' + BOUNDARY + '\r\nContent-Disposition: form-data; name="upload"; filename="data.bin"\r\nContent-Type: application/octet-stream\r\n\r\n'));
	parts.push(file);
	parts.push(Buffer.from('\r\n--' + BOUNDARY + '\r\nContent-Disposition: form-data; name="last"\r\n\r\nthe end\r\n--' + BOUNDARY + '--\r\n'));
	return { body: Buffer.concat(parts), file: file };
}

// Parses chunks, "limit" is the max. size of the whole body
function parse(chunks, limit, each) {
	return new Promise(function(resolve) {

		var stream = new Events.EventEmitter();
		var timer = setTimeout(() => resolve({ err: 'timeout', body: {}, files: [] }), 3000);
		var parser = F.TUtils.multipartparser(BOUNDARY, stream, function(err, meta) {
			clearTimeout(timer);
			var output = { err: err, body: meta.body, files: [], max: max };
			for (let file of meta.files) {
				let data = null;
				try {
					data = Fs.readFileSync(file.path);
					Fs.unlinkSync(file.path);
				} catch (e) {}
				output.files.push({ name: file.name, filename: file.filename, size: file.size, data: data });
			}
			resolve(output);
		});

		var max = 0;

		parser.skipcheck = true;

		if (limit)
			parser.limits.total = limit;

		for (let chunk of chunks) {
			stream.emit('data', chunk);
			// The biggest buffer kept by the parser
			if (parser.buffer && parser.buffer.length > max)
				max = parser.buffer.length;
		}

		stream.emit('end');
	});
}

function check(output, expected) {

	if (output.err)
		return 'error ' + output.err;

	if (output.body.first !== 'hello world' || output.body.last !== 'the end')
		return 'body ' + JSON.stringify(output.body);

	if (output.files.length !== 1)
		return 'files ' + output.files.length;

	var file = output.files[0];

	if (file.name !== 'upload' || file.filename !== 'data.bin' || file.size !== expected.length)
		return 'file meta';

	if (!file.data || !file.data.equals(expected))
		return 'file data';

	return null;
}

function split(body, size) {
	var chunks = [];
	for (let i = 0; i < body.length; i += size)
		chunks.push(body.subarray(i, i + size));
	return chunks;
}

F.run({ port: PORT, release: true, watcher: false });

ON('ready', function() {

	Fs.mkdirSync(TMP, { recursive: true });

	Test.push('Multipart parser', function(next) {

		(async function() {

			var m = build(600);
			var errors = [];

			// The body divided at every position: the boundary, the header and the delimiter can be divided between chunks
			for (let i = 1; i < m.body.length; i++) {
				let err = check(await parse([m.body.subarray(0, i), m.body.subarray(i)]), m.file);
				err && errors.push(i + ': ' + err);
			}

			Test.print('The body divided into two chunks at every position', errors.length ? (errors.length + 'x, e.g. ' + errors.slice(0, 3).join(' | ')) : null);

			errors = [];

			for (let size of [1, 2, 3, 7, 16, 41, 64, 100]) {
				let err = check(await parse(split(m.body, size)), m.file);
				err && errors.push(size + ': ' + err);
			}

			Test.print('The body divided into chunks of a fixed size', errors.length ? errors.join(' | ') : null);

			// A body without the boundary can't be buffered endlessly
			var limit = 256 * 1024;
			var garbage = split(Buffer.alloc(8 * MB, 65), 65536);
			var output = await parse(garbage, limit);
			Test.print('A body without the boundary is refused', output.err && output.max < MB ? null : ('error: ' + output.err + ', buffer: ' + output.max));

			// A header of a part without its end can't be buffered endlessly
			garbage.unshift(Buffer.from('--' + BOUNDARY + '\r\nContent-Dis'));
			output = await parse(garbage);
			Test.print('A part header without its end is refused', output.err && output.max < MB ? null : ('error: ' + output.err + ', buffer: ' + output.max));

			// A file bigger than the limit
			var big = build(MB);
			output = await parse(split(big.body, 65536), limit);
			Test.print('A file bigger than the limit is refused', output.err ? null : 'no error');

			// A big file is not kept in the memory
			output = await parse(split(big.body, 16384));
			var err = check(output, big.file);
			Test.print('A big file is streamed', err || (output.max < 131072 ? null : ('buffer: ' + output.max)));

			next();

		})();
	});

	Test.run();
});
