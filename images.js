// Total.js Images
// The MIT License
// Copyright 2014-2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const D = F.isWindows ? '"' : '\'';
const SOF = { 0xc0: true, 0xc1: true, 0xc2: true, 0xc3: true, 0xc5: true, 0xc6: true, 0xc7: true, 0xc9: true, 0xca: true, 0xcb: true, 0xcd: true, 0xce: true, 0xcf: true };
const CMD_CONVERT = { gm: 'gm', im: 'convert', magick: 'magick' };
const CMD_CONVERT2 = { gm: 'gm convert', im: 'convert', magick: 'magick' };
const CMD_IDENTIFY = { gm: ['gm', 'identify'], im: ['identify'], magick: ['magick', 'identify'] };
const SUPPORTED = { jpg: 1, png: 1, gif: 1, apng: 1, jpeg: 1, heif: 1, heic: 1, webp: 1, ico: 1 };

const REG_SVG = /<svg(?=[\s>])(?:[^>"']|"[^"]*"|'[^']*')*/i;
const REG_SVGATTR = /\s([^\s=/"'<>]+)\s*=\s*("[^"]*"|'[^']*')/g;
const REG_SVGSIZE = /^\s*(\d+(?:\.\d+)?|\.\d+)\s*(px|pt|pc|mm|cm|in)?\s*$/i;
const REG_ESCAPE = F.isWindows ? /"/g : /'/g;
const REG_TYPE = /[^a-z0-9]/gi;
const REG_FILENAME = /^[-|@]/;
const REG_SIZE = /^(\d+)?(?:x(\d+)?)?[\^>!]*$/;
const REG_SPACE = /\s/;

const SVGUNITS = { px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96 };
const SVGHEADER = 1024 * 64;

// The converter reads a big JPEG directly in a smaller size. The size is 3x bigger than the output, so the quality stays the same.
const HINT = 3;
const HINT_RESIZE = { '-resize': 1, '-thumbnail': 1, '-scale': 1 };
const HINT_SKIP = { '-filter': 1, '-limit': 1, '-background': 1, '-gravity': 1, '-quality': 1, '-fill': 1, '+profile': 1 };
const HINT_TYPES = { jpg: 1, jpeg: 1, bin: 1, '': 1 };

// The output is stored in the memory, so a slow client doesn't block the converter
const OUTPUT_OPT = { highWaterMark: 1024 * 1024 * 64 };
const RELEASE = 10000;

const QUEUE = [];
var running = 0;

function u16(buf, o) {
	return buf[o] << 8 | buf[o + 1];
}

function u32(buf, o) {
	return (buf[o] << 24 | buf[o + 1] << 16 | buf[o + 2] << 8 | buf[o + 3]) >>> 0;
}

exports.measureGIF = function(buffer) {
	return buffer.length < 10 || buffer.toString('latin1', 0, 3) !== 'GIF' ? null : { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
};

// MIT
// Written by TJ Holowaychuk
// visionmedia
exports.measureJPG = function(buffer) {

	var len = buffer.length;
	var o = 0;

	var jpeg = 0xff == buffer[0] && 0xd8 == buffer[1];
	if (jpeg) {
		o += 2;
		while (o < len) {

			// A damaged file must not loop forever: stay inside the buffer
			while (o < len && 0xff != buffer[o]) o++;
			while (o < len && 0xff == buffer[o]) o++;

			if (o >= len)
				break;

			if (SOF[buffer[o]])
				return { width: u16(buffer, o + 6), height: u16(buffer, o + 4) };

			// The length of a segment includes its own two bytes: less than 2 is not valid
			var size = u16(buffer, o + 1);
			if (!(size >= 2))
				break;

			o += size;
		}
	}

	return null;
};

// MIT
// Written by TJ Holowaychuk
// visionmedia
exports.measurePNG = function(buffer) {
	return buffer.length < 24 || buffer.toString('latin1', 1, 4) !== 'PNG' ? null : { width: u32(buffer, 16), height: u32(buffer, 16 + 4) };
};

function svgsize(value) {
	var match = value ? value.match(REG_SVGSIZE) : null;
	return match ? Math.round(+match[1] * (match[2] ? SVGUNITS[match[2].toLowerCase()] : 1)) : 0;
}

exports.measureSVG = function(buffer) {

	// Only attributes of the root element
	var root = buffer.toString('utf8', 0, SVGHEADER).match(REG_SVG);
	if (!root)
		return null;

	var attrs = {};

	for (let m of root[0].matchAll(REG_SVGATTR)) {
		let name = m[1].toLowerCase();
		if (name === 'width' || name === 'height' || name === 'viewbox')
			attrs[name] = m[2].substring(1, m[2].length - 1);
	}

	var width = svgsize(attrs.width);
	var height = svgsize(attrs.height);

	if ((!width || !height) && attrs.viewbox) {
		let box = attrs.viewbox.trim().split(/[\s,]+/);
		let w = +box[2];
		let h = +box[3];
		if (w > 0 && h > 0) {
			if (width)
				height = Math.round(width * h / w);
			else if (height)
				width = Math.round(height * w / h);
			else {
				width = Math.round(w);
				height = Math.round(h);
			}
		}
	}

	return width || height ? { width: width, height: height } : null;
};

// image-size
// Git: https://github.com/image-size/image-size
// MIT License
exports.measureWEBP = function(buffer) {

	var header = buffer.toString('ascii', 12, 16);

	// The smallest lossless image can have less than 30 bytes
	if (buffer.length < (header === 'VP8L' ? 25 : 30))
		return null;

	buffer = buffer.slice(20, 30);

	if (header === 'VP8X') {
		var extendedheader = buffer[0];
		var start = (extendedheader & 0xc0) === 0;
		var end = (extendedheader & 0x01) === 0;
		if (start && end)
			return { width: 1 + buffer.readUIntLE(4, 3), height: 1 + buffer.readUIntLE(7, 3) }
	}

	if (header === 'VP8 ' && buffer[0] !== 0x2f)
		return { width: buffer.readInt16LE(6) & 0x3fff, height: buffer.readInt16LE(8) & 0x3fff };

	var signature = buffer.toString('hex', 3, 6);
	if (header === 'VP8L' && signature !== '9d012a')
		return { width: 1 + (((buffer[2] & 0x3F) << 8) | buffer[1]), height: 1 + (((buffer[4] & 0xF) << 10) | (buffer[3] << 2) | ((buffer[2] & 0xC0) >> 6)) };

	return null;
};

// image-size
// Git: https://github.com/image-size/image-size
// MIT License
exports.measureBMP = function(buffer) {
	return buffer.length < 26 || buffer.toString('latin1', 0, 2) !== 'BM' ? null : { width: buffer.readUInt32LE(18), height: Math.abs(buffer.readInt32LE(22)) };
};

// image-size
// Git: https://github.com/image-size/image-size
// MIT License
exports.measurePSD = function(buffer) {
	return buffer.length < 22 || buffer.toString('latin1', 0, 4) !== '8BPS' ? null : { width: buffer.readUInt32BE(18), height: buffer.readUInt32BE(14) };
};

exports.measure = function(type, buffer) {
	switch (type) {
		case '.jpg':
		case '.jpeg':
		case 'jpg':
		case 'jpeg':
		case 'image/jpeg':
			return exports.measureJPG(buffer);
		case '.png':
		case 'png':
		case 'image/png':
			return exports.measurePNG(buffer);
		case '.svg':
		case 'svg':
		case 'image/svg+xml':
			return exports.measureSVG(buffer);
		case '.gif':
		case 'gif':
		case 'image/gif':
			return exports.measureGIF(buffer);
		case '.webp':
		case 'webp':
		case 'image/webp':
			return exports.measureWEBP(buffer);
		case '.psd':
		case 'psd':
		case 'image/vnd.adobe.photoshop':
			return exports.measurePSD(buffer);
		case '.bmp':
		case 'bmp':
		case 'image/bmp':
			return exports.measureBMP(buffer);
	}
};

// Splits a raw command to arguments in the same way as a shell: spaces, quotes and "\\" (not on Windows)
function parseargs(value) {

	var arr = [];
	var quote = '';
	var arg = null;

	for (var i = 0; i < value.length; i++) {
		var c = value[i];
		if (c === '\\' && !F.isWindows && quote !== '\'' && i < value.length - 1 && (!quote || value[i + 1] === '"' || value[i + 1] === '\\'))
			arg = (arg || '') + value[++i];
		else if (quote) {
			if (c === quote)
				quote = '';
			else
				arg += c;
		} else if (c === '"' || c === '\'') {
			quote = c;
			arg = arg || '';
		} else if (REG_SPACE.test(c)) {
			if (arg != null) {
				arr.push(arg);
				arg = null;
			}
		} else
			arg = (arg || '') + c;
	}

	arg != null && arr.push(arg);
	return arr;
}

// A name of the file can't be used as an option or a command
function safename(filename) {
	return filename !== '-' && REG_FILENAME.test(filename) ? ('./' + filename) : filename;
}

function next() {

	var limit = F.config.$imageprocesses || F.Os.cpus().length || 1;

	while (QUEUE.length && running < limit) {
		let task = QUEUE.shift();
		if (!task.canceled)
			execute(task);
	}
}

function execute(task) {

	var released = false;
	var finished = false;
	var stderr = '';
	var cmd;

	var release = function() {
		if (!released) {
			released = true;
			running--;
			next();
		}
	};

	running++;

	// A process waiting for its input can't block other images
	var timeout = setTimeout(release, RELEASE);

	var done = function(err) {

		if (finished)
			return;

		finished = true;
		clearTimeout(timeout);

		var input = task.input;
		if (input) {
			// The rest of the input isn't needed, but the source must be closed
			cmd && input.unpipe && input.unpipe(cmd.stdin);
			input.resume && !input.destroyed && input.resume();
		}

		task.callback(err);
		release();
	};

	try {
		cmd = F.Child.spawn(task.cmd, task.args, { stdio: [task.input ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true });
	} catch (e) {
		done(e);
		return;
	}

	task.process = cmd;
	cmd.on('error', done);
	cmd.stderr.on('data', function(chunk) {
		if (stderr.length < 4096)
			stderr += chunk.toString('utf8');
	});

	cmd.on('close', function(code, signal) {
		if (code === 0) {
			done(null);
			return;
		}
		var err = new Error('Command failed: ' + task.cmd + ' ' + task.args.join(' ') + '\n' + stderr);
		err.code = code;
		err.signal = signal;
		done(err);
	});

	if (task.onstdout)
		task.onstdout(cmd.stdout);
	else
		cmd.stdout.resume();

	if (task.input) {
		// The process can end without reading of all data
		cmd.stdin.on('error', NOOP);
		if (task.input instanceof Buffer)
			cmd.stdin.end(task.input);
		else
			task.input.pipe(cmd.stdin);
	}
}

function cancel(task, err) {
	if (task.canceled)
		return;
	task.canceled = true;
	if (task.process)
		task.process.kill();
	else {
		let index = QUEUE.indexOf(task);
		index !== -1 && QUEUE.splice(index, 1);
	}
	task.callback(err);
}

function run(self, args, writer, onstdout, callback) {

	var task = {};
	task.cmd = CMD_CONVERT[self.shell] || self.shell;
	task.args = args;
	task.input = self.stream;
	task.onstdout = onstdout;
	task.callback = function(err) {
		task.callback = NOOP;
		callback(err);
	};

	if (writer) {
		if (!task.input)
			task.input = new F.Stream.PassThrough();
		writer(task.input);
	}

	// A source can fail or can be closed earlier than the process is started
	if (task.input && !(task.input instanceof Buffer)) {
		if (task.input instanceof F.Stream.Readable)
			F.Stream.finished(task.input, { writable: false }, err => err && cancel(task, err));
		else if (task.input.on)
			task.input.on('error', err => cancel(task, err));
	}

	QUEUE.push(task);
	next();
	return task;
}

function Image(filename, cmd, width, height) {
	var t = this;
	var type = typeof(filename);
	t.width = width;
	t.height = height;
	t.builder = [];
	t.filename = type === 'string' ? filename : null;
	t.stream = type === 'object' ? filename : null;
	t.type = type === 'string' ? F.TUtils.getExtension(filename) : 'jpg';

	// Temporary files: the converter keeps the format of the input
	if (t.type === 'bin')
		t.type = '';

	t.islimit = false;
	t.shell = cmd || F.config.$imageconverter;
}

var ImageProto = Image.prototype;

ImageProto.clear = function() {
	var self = this;
	self.builder = [];
	self.islimit = false;
	return self;
};

const MEASURE_TYPES = { '.jpg': 65536, '.jpeg': 65536, '.svg': SVGHEADER, '.gif': 64, '.png': 64, '.webp': 64, '.bmp': 64, '.psd': 64 };
const MEASURE_MAX = 1024 * 1024;

ImageProto.measure = function(callback) {

	var self = this;

	if (!self.filename) {
		callback(new Error('Measure does not support stream.'));
		return self;
	}

	var index = self.filename.lastIndexOf('.');
	var extension = index === -1 ? '' : self.filename.substring(index).toLowerCase();
	var size = MEASURE_TYPES[extension];

	if (!size) {
		callback(new Error('This type of file is not supported.'));
		return self;
	}

	F.stats.performance.open++;
	F.Fs.open(self.filename, 'r', function(err, fd) {

		if (err) {
			callback(err);
			return;
		}

		var done = (err, response) => F.Fs.close(fd, () => err ? callback(err) : callback(null, response));

		var read = function(size) {
			F.Fs.read(fd, Buffer.allocUnsafe(size), 0, size, 0, function(err, count, buffer) {

				if (err) {
					done(err);
					return;
				}

				var response = exports.measure(extension, buffer.subarray(0, count)) || null;

				// JPEG can contain big meta data (a preview, a color profile) before the size
				if (!response && count === size && size < MEASURE_MAX && (extension === '.jpg' || extension === '.jpeg'))
					read(MEASURE_MAX);
				else
					done(null, response);
			});
		};

		read(size);
	});

	return self;
};

ImageProto.save = function(filename, callback, writer) {

	var self = this;

	if (typeof(filename) === 'function') {
		callback = filename;
		filename = null;
	}

	!self.builder.length && self.minify();
	filename = filename || self.filename || '';

	var args = self.arg(self.filename ? self.filename : '-', filename);

	run(self, args, writer, null, function(err) {

		self.clear();

		if (err) {
			callback && callback(err, false);
			return;
		}

		var middleware = F.routes.imagesmiddleware[F.TUtils.getExtension(filename) || self.type];
		if (!middleware) {
			callback && callback(null, true);
			return;
		}

		F.stats.performance.open++;

		var tmp = filename + '_';
		F.Stream.pipeline(F.Fs.createReadStream(filename), middleware(), F.Fs.createWriteStream(tmp), function(err) {
			if (err)
				F.Fs.unlink(tmp, () => callback && callback(err, false));
			else
				F.Fs.rename(tmp, filename, err => callback && callback(err, !err));
		});
	});

	return self;
};

ImageProto.pipe = function(stream, type, options) {

	var self = this;

	if (typeof(type) === 'object') {
		options = type;
		type = null;
	}

	var output = self.writer(type);

	output.on('error', function(err) {

		// Removes the internal error handler of the pipe
		output.unpipe(stream);

		if (stream.listenerCount && stream.listenerCount('error')) {
			if (stream.destroy)
				stream.destroy(err);
			else
				stream.emit('error', err);
		} else {
			F.error(err, 'Image.pipe()');
			if (stream.destroy)
				stream.destroy();
			else
				stream.end();
		}
	});

	// The process isn't needed when the target is closed
	stream.on('close', () => output.destroy());
	output.pipe(stream, options);
	return self;
};

ImageProto.writer = function(type, writer) {

	var self = this;

	!self.builder.length && self.minify();

	if (!type || !SUPPORTED[type])
		type = self.type;

	type = type.replace(REG_TYPE, '');

	F.stats.performance.open++;

	var output = new F.Stream.PassThrough(OUTPUT_OPT);
	var args = self.arg(self.filename ? self.filename : '-', (type ? type + ':' : '') + '-');
	var pending = 2;
	var size = 0;

	var done = () => !--pending && output.end();

	var fail = function(err) {
		if (output.destroyed)
			return;
		if (output.listenerCount('error'))
			output.destroy(err);
		else {
			F.error(err, 'Image.writer()');
			output.end();
		}
	};

	var onstdout = function(stdout) {
		var middleware = F.routes.imagesmiddleware[type];
		var source = stdout;
		stdout.on('data', chunk => size += chunk.length);
		if (middleware) {
			source = middleware();
			source.on('error', fail);
			stdout.pipe(source);
		}
		source.on('end', done);
		source.pipe(output, { end: false });
	};

	var task = run(self, args, writer, onstdout, function(err) {
		// A converter can return an error code with the image too (e.g. the image is slightly damaged)
		if (err && (!size || !task || task.canceled))
			setImmediate(fail, err);
		else
			done();
	});

	output.on('close', () => !output.readableEnded && cancel(task));
	return output;
};

// Commands for the converter: commands before the input and commands after the input
ImageProto.$commands = function() {

	var self = this;

	if (!self.islimit) {
		var tmp = F.config.$imagememory;
		if (tmp) {
			self.limit('memory', Math.round((1500 / 100) * tmp) + 'MB');
			self.limit('map', Math.round((3000 / 100) * tmp) + 'MB');
		}
	}

	self.builder.sort(sort);

	var before = [];
	var after = [];

	for (let m of self.builder)
		(m.args[0] === '-limit' ? before : after).push(m);

	var hint = self.$hint(after);
	hint && before.push(hint);

	return { before: before, after: after };
};

ImageProto.$hint = function(commands) {

	var self = this;

	if (self.filename && !HINT_TYPES[F.TUtils.getExtension(self.filename)])
		return;

	for (let m of commands) {

		let key = m.args[0];

		if (HINT_RESIZE[key]) {
			let size = m.args.length === 2 ? m.args[1].match(REG_SIZE) : null;
			if (size && (size[1] || size[2])) {
				// A missing side is replaced with 1 px, the bigger ratio is used
				let value = (size[1] * HINT || 1) + 'x' + (size[2] * HINT || 1);
				return create(self.shell === 'gm' ? '-size' : '-define', self.shell === 'gm' ? value : ('jpeg:size=' + value));
			}
			return;
		}

		// The size of the original image is important for other commands
		if (!HINT_SKIP[key])
			return;
	}
};

ImageProto.cmd = function(filenameFrom, filenameTo) {
	var self = this;
	var commands = self.$commands();
	var arr = [CMD_CONVERT2[self.shell] || self.shell];

	for (let m of commands.before)
		arr.push(m.cmd);

	arr.push(wrap(filenameFrom));

	for (let m of commands.after)
		arr.push(m.cmd);

	arr.push(wrap(filenameTo));
	return arr.join(' ');
};

function sort(a, b) {
	return (a.priority || 0) - (b.priority || 0);
}

// Returns arguments for the process, they aren't evaluated by a shell
ImageProto.arg = function(first, last) {

	var self = this;
	var commands = self.$commands();
	var arr = [];

	if (self.shell === 'gm')
		arr.push('convert');

	for (let m of commands.before)
		arr.push.apply(arr, m.args);

	first && arr.push(safename(first));

	for (let m of commands.after)
		arr.push.apply(arr, m.args);

	last && arr.push(safename(last));
	return arr;
};

ImageProto.identify = function(callback) {

	var self = this;

	if (!self.filename) {
		callback(new Error('Identify does not support stream.'), null);
		return self;
	}

	var cmd = CMD_IDENTIFY[self.shell] || CMD_IDENTIFY.im;

	F.Child.execFile(cmd[0], cmd.slice(1).concat('-format', '%m %w %h\n', safename(self.filename)), function(err, stdout) {

		if (err) {
			callback(err, null);
			return;
		}

		// Animations contain more lines
		var arr = stdout.trim().split(REG_SPACE);
		callback(null, { type: arr[0], width: F.TUtils.parseInt(arr[1]), height: F.TUtils.parseInt(arr[2]) });
	});

	return self;
};

function create(key, value, priority, encode) {

	var cmd = key;
	var args = parseargs(key);

	if (value != null) {
		if (encode && typeof(value) === 'string') {
			cmd += ' ' + wrap(value, true);
			args.push(value);
		} else {
			cmd += ' ' + value;
			args.push.apply(args, parseargs(value + ''));
		}
	}

	return { cmd: cmd, args: args, priority: priority };
}

ImageProto.push = function(key, value, priority, encode) {
	this.builder.push(create(key, value, priority, encode));
	return this;
};

ImageProto.output = function(type) {
	var self = this;
	if (type[0] === '.')
		type = type.substring(1);
	self.type = type;
	return self;
};

ImageProto.resize = function(w, h, options) {
	options = options || '';

	var self = this;
	var size = '';

	if (w && h)
		size = w + 'x' + h;
	else if (w && !h)
		size = w + 'x';
	else if (!w && h)
		size = 'x' + h;

	return self.push('-resize', size + options, 1, true);
};

ImageProto.thumbnail = function(w, h, options) {
	options = options || '';

	var self = this;
	var size = '';

	if (w && h)
		size = w + 'x' + h;
	else if (w && !h)
		size = w;
	else if (!w && h)
		size = 'x' + h;

	return self.push('-thumbnail', size + options, 1, true);
};

ImageProto.geometry = function(w, h, options) {
	options = options || '';

	var self = this;
	var size = '';

	if (w && h)
		size = w + 'x' + h;
	else if (w && !h)
		size = w;
	else if (!w && h)
		size = 'x' + h;

	return self.push('-geometry', size + options, 1, true);
};


ImageProto.filter = function(type) {
	return this.push('-filter', type, 0, true);
};

ImageProto.trim = function() {
	return this.push('-trim +repage', null, 1);
};

ImageProto.limit = function(type, value) {
	this.islimit = true;
	return this.push('-limit', type + ' ' + value, 1);
};

ImageProto.extent = function(w, h, x, y) {

	var self = this;
	var size = '';

	if (w && h)
		size = w + 'x' + h;
	else if (w && !h)
		size = w;
	else if (!w && h)
		size = 'x' + h;

	if (x || y) {
		!x && (x = 0);
		!y && (y = 0);
		size += (x >= 0 ? '+' : '') + x + (y >= 0 ? '+' : '') + y;
	}

	return self.push('-extent', size, 4, true);
};

ImageProto.miniature = function(w, h, color, filter) {
	return this.filter(filter || 'Hamming').thumbnail(w, h).background(color ? color : 'white').align('center').extent(w, h);
};

/**
 * Resize picture to center
 * @param {Number} w
 * @param {Number} h
 * @param {String} color Optional, background color.
 * @return {Image}
 */
ImageProto.resizecenter = function(w, h, color) {
	return this.resize(w, h, '^').background(color ? color : 'white').align('center').crop(w, h);
};

/**
 * Resize picture to align
 * @param {Number} w
 * @param {Number} h
 * @param {String} align (top, center, bottom)
 * @param {String} color Optional, background color.
 * @return {Image}
 */
ImageProto.resizealign = function(w, h, align, color) {
	return this.resize(w, h, '^').background(color ? color : 'white').align(align || 'center').crop(w, h);
};

ImageProto.scale = function(w, h, options) {
	options = options || '';

	var self = this;
	var size = '';

	if (w && h)
		size = w + 'x' + h;
	else if (w && !h)
		size = w;
	else if (!w && h)
		size = 'x' + h;

	return self.push('-scale', size + options, 1, true);
};

ImageProto.crop = function(w, h, x, y) {
	return this.push('-crop', w + 'x' + h + '+' + (x || 0) + '+' + (y || 0), 4, true);
};

ImageProto.quality = function(percentage) {
	return this.push('-quality', percentage || 80, 5, true);
};

ImageProto.align = function(type) {

	var output;

	switch (type) {
		case 'left top':
		case 'top left':
			output = 'NorthWest';
			break;
		case 'left bottom':
		case 'bottom left':
			output = 'SouthWest';
			break;
		case 'right top':
		case 'top right':
			output = 'NorthEast';
			break;
		case 'right bottom':
		case 'bottom right':
			output = 'SouthEast';
			break;
		case 'left center':
		case 'center left':
		case 'left':
			output = 'West';
			break;
		case 'right center':
		case 'center right':
		case 'right':
			output = 'East';
			break;
		case 'bottom center':
		case 'center bottom':
		case 'bottom':
			output = 'South';
			break;
		case 'top center':
		case 'center top':
		case 'top':
			output = 'North';
			break;
		case 'center center':
		case 'center':
		case 'middle':
			output = 'Center';
			break;
		default:
			output = type;
			break;
	}

	output && this.push('-gravity', output, 3, true);
	return this;
};

ImageProto.gravity = function(type) {
	return this.align(type);
};

ImageProto.blur = function(radius) {
	return this.push('-blur', radius, 10, true);
};

ImageProto.normalize = function() {
	return this.push('-normalize', null, 10);
};

ImageProto.rotate = function(deg) {
	return this.push('-rotate', deg || 0, 8, true);
};

ImageProto.flip = function() {
	return this.push('-flip', null, 10);
};

ImageProto.flop = function() {
	return this.push('-flop', null, 10);
};

ImageProto.define = function(value) {
	return this.push('-define', value, 10, true);
};

ImageProto.minify = function() {
	return this.push('+profile', '*', 0, true);
};

ImageProto.grayscale = function() {
	return this.push('-colorspace', 'Gray', 10, true);
};

ImageProto.bitdepth = function(value) {
	return this.push('-depth', value, 10, true);
};

ImageProto.colors = function(value) {
	return this.push('-colors', value, 10, true);
};

ImageProto.background = function(color) {
	return this.push('-background', color, 2, true).push('-extent 0x0', null, 3);
};

ImageProto.fill = function(color) {
	return this.push('-fill', color, 2, true);
};

ImageProto.sepia = function() {
	return this.push('-modulate', '115,0,100', 4).push('-colorize', '7,21,50', 5);
};

ImageProto.watermark = function(filename, x, y, w, h) {
	return this.push('-draw', 'image over {1},{2} {3},{4} "{0}"'.format(filename.replace(/"/g, ''), x || 0, y || 0, w || 0, h || 0), 6, true);
};

ImageProto.make = function(fn) {
	fn.call(this, this);
	return this;
};

ImageProto.command = function(key, value, priority, esc) {

	if (priority === true) {
		priority = 0;
		esc = true;
	}

	return this.push(key, value, priority == null ? 10 : priority, esc);
};

function wrap(value, force) {
	return value === '-' && !force ? value : (D + value.replace(REG_ESCAPE, F.isWindows ? '' : '\'\\\'\'') + D);
}

exports.Image = Image;

exports.load = function(filename, cmd, width, height) {
	return new Image(filename, cmd, width, height);
};

exports.middleware = function(type, fn) {
	if (type[0] === '.')
		type = type.substring(1);
	F.routes.imagesmiddleware[type] = fn;
};