/* eslint-disable */
require('../../index'); // Total.js framework v5
require('../../test'); // Unit test module

const Fs = require('fs');
const Os = require('os');
const Path = require('path');
const Readable = require('stream').Readable;
const U = F.TUtils;

Test.push('Streamers and Chunker', function(next) {

	var check = (name, ok, detail) => Test.print(name, ok ? null : ('Unexpected value: ' + JSON.stringify(detail === undefined ? null : detail).substring(0, 400)));
	var same = (name, value, expected) => check(name, JSON.stringify(value) === JSON.stringify(expected), value);
	var pause = ms => new Promise(resolve => setTimeout(resolve, ms));

	setTimeout(async function() {

		var dir = Fs.mkdtempSync(Path.join(Os.tmpdir(), 'total5streamers-'));
		var tmp = F.temporary.directories.tmp;
		F.temporary.directories.tmp = dir;

		try {

			// Streamer
			var stream = (chunks, beg, end, raw) => new Promise(function(resolve) {
				var output = [];
				var s = Readable.from(chunks.map(n => Buffer.from(n)));
				var add = value => { output.push(value); };
				s.on('data', raw ? U.streamer2(beg, end, add, 0, s) : end ? U.streamer(beg, end, add, 0, s) : U.streamer(beg, add, 0, s));
				s.on('close', () => resolve(output.map(n => n.toString('utf8'))));
			});

			same('streamer() with the delimiter at the end', await stream(['a\nb', '\n'], '\n'), ['a\n', 'b\n']);
			same('streamer() without the delimiter at the end', await stream(['a\nb'], '\n'), ['a\n', 'b\n']);
			same('streamer() with a divided delimiter', await stream(['a-', '-b-', 'c--'], '--'), ['a--', 'b-c--']);

			// All possible chunks
			var text = 'xx<i>1</i><<i>čaj</i>yy</i><i></i><i><i>2</i>zz<i>3';
			var expected = ['<i>1</i>', '<i>čaj</i>', '<i></i>', '<i><i>2</i>', '<i>3</i>'];
			var source = Buffer.from(text);
			var valid = true;
			for (var i = 1; i <= source.length; i++) {
				var chunks = [];
				for (var j = 0; j < source.length; j += i)
					chunks.push(source.subarray(j, j + i));
				for (var raw of [false, true]) {
					if (JSON.stringify(await stream(chunks, '<i>', '</i>', raw)) !== JSON.stringify(expected))
						valid = false;
				}
			}
			check('streamer() and streamer2() with chunks of all sizes', valid);

			var count = 0;
			var fn = U.streamer('\n', function() {
				count++;
				return false;
			});
			fn(Buffer.from('1\n2\n'));
			fn(Buffer.from('3\n'));
			check('streamer() can be canceled', count === 1, count);

			// AI streamer
			var ai = function(chunks, end) {
				var output = { lines: [], messages: 0 };
				var fn = U.aistreamer(line => output.lines.push(line), () => output.messages++);
				for (var chunk of chunks)
					fn(Buffer.from(chunk));
				end && fn();
				return output;
			};
			var msg = value => '{"choices":[{"delta":{"content":"' + value + '"}}]}';

			same('aistreamer() LF', ai(['data: ' + msg('a') + '\n\ndata: ' + msg('b') + '\n\ndata: [DONE]\n\n']), { lines: ['ab'], messages: 2 });
			same('aistreamer() CRLF', ai(['data: ' + msg('a') + '\r\n\r\ndata: [DONE]\r\n\r\n']), { lines: ['a'], messages: 1 });
			same('aistreamer() comments and events', ai([': keep-alive\n\nevent: message\ndata: ' + msg('a') + '\n\ndata: [DONE]\n']), { lines: ['a'], messages: 1 });
			same('aistreamer() without a space', ai(['data:' + msg('a') + '\ndata:[DONE]\n']), { lines: ['a'], messages: 1 });
			same('aistreamer() invalid JSON', ai(['data: {bad\ndata: ' + msg('a') + '\ndata: [DONE]\n']), { lines: ['a'], messages: 1 });
			same('aistreamer() Ollama without a new line', ai(['{"message":{"content":"a"}}\n{"message":{"con', 'tent":"b"},"done":true}']), { lines: ['ab'], messages: 2 });
			same('aistreamer() end of the stream', ai(['data: ' + msg('a')], true), { lines: ['a'], messages: 1 });

			// File streamer
			var read = filename => new Promise(function(resolve) {
				var output = { size: 0, percentage: 0 };
				var timeout = setTimeout(resolve, 1000, output);
				U.filestreamer(filename, function(buffer, next, percentage) {
					output.size += buffer.length;
					output.percentage = percentage;
					next();
				}, function(err) {
					clearTimeout(timeout);
					output.end = true;
					output.err = !!err;
					resolve(output);
				});
			});

			var filename = Path.join(dir, 'file.bin');
			Fs.writeFileSync(filename, Buffer.alloc(50000, 97));
			same('filestreamer()', await read(filename), { size: 50000, percentage: 100, end: true, err: false });

			if (!F.isWindows) {
				Fs.symlinkSync(filename, filename + '.link');
				same('filestreamer() with a symlink', await read(filename + '.link'), { size: 50000, percentage: 100, end: true, err: false });
				if (process.getuid && process.getuid()) {
					Fs.writeFileSync(filename + '.denied', 'a', { mode: 0 });
					same('filestreamer() without permissions', await read(filename + '.denied'), { size: 0, percentage: 0, end: true, err: true });
				}
			}

			// Chunker
			var each = chunker => new Promise(function(resolve) {
				var output = { pages: [], percentage: [] };
				var timeout = setTimeout(resolve, 2000, output);
				var time = Date.now();
				chunker.each(function(items, next) {
					output.pages.push(items.length);
					output.percentage.push(chunker.percentage);
					next();
				}, function(err) {
					clearTimeout(timeout);
					output.err = !!err;
					output.time = Date.now() - time;
					resolve(output);
				});
			});

			var write = function(name, compress) {
				var chunker = U.chunker(name, 2);
				chunker.autoremove = false;
				chunker.compress = compress;
				for (var i = 0; i < 5; i++)
					chunker.write({ index: i });
				return chunker.end();
			};

			var chunker = write('test', true);
			var res = await each(chunker);
			same('Chunker with compression', [res.pages, res.percentage, res.err], [[2, 2, 1], [34, 67, 100], false]);
			check('Chunker does not wait after writing', res.time < 200, res.time);
			res = await each(write('plain', false));
			same('Chunker without compression', [res.pages, res.percentage, res.err], [[2, 2, 1], [34, 67, 100], false]);

			await each(write('anothertest', true));
			var loaded = U.chunker('test', 2);
			await loaded.load();
			check('Chunker.load() reads own files only', loaded.index === 3, loaded.index);
			res = await each(loaded);
			same('Chunker.each() after load()', [res.pages, res.percentage, res.err], [[2, 2, 1], [34, 67, 100], false]);

			res = await each(U.chunker('not/existing/directory', 1).write(1));
			check('Chunker returns an error of writing', res.err === true && !res.pages.length, res);

			chunker = write('destroyed', true);
			chunker.destroy();
			await pause(300);
			var files = Fs.readdirSync(dir);
			check('Chunker.destroy() removes files', !files.some(n => n.indexOf('destroyed') !== -1), files);

		} catch (e) {
			check('Unexpected exception', false, e.stack);
		}

		F.temporary.directories.tmp = tmp;
		Fs.rmSync(dir, { recursive: true, force: true });
		next();

	}, 500);

});

Test.run(() => process.exit(0));
