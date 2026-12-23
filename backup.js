// Backup and restore
// The MIT License
// Copyright 2012-2026 (c) Peter Širka <petersirka@gmail.com>

'use strict';

// One line of the backup:
// "/directory/   : #"
// "/file.txt     : content compressed with GZIP and encoded in Base64"

const IGNORE = new Set(['.ds_store', '.gitignore', '.npmignore', '.git']);
const GZIP = { memLevel: 9 };
const THREADS = 8;               // count of small files processed at the same time
const LIMIT = 1024 * 1024;       // bigger files are processed as a stream
const HEADER = 64 * 1024;        // max. length of the name

var COUNTER = 0;

// Returns an index of the separator between a name and a value: "/name    : value"
// The name can contain ":" too, "-1" means that more data are needed
function restoreseparator(data, end, isend) {

	var index = data.indexOf(58);
	var first = index;

	while (index !== -1 && index < end) {

		let beg = index + (data[index + 1] === 32 ? 2 : 1);

		if (!isend && beg + 4 > data.length)
			return -1;

		// Directory or GZIP in Base64
		if ((data[beg] === 35 && (beg + 1 >= end || data[beg + 1] === 10 || data[beg + 1] === 13)) || data.toString('latin1', beg, beg + 4) === 'H4sI')
			return index;

		index = data.indexOf(58, index + 1);
	}

	// The value isn't valid, but the name can be recognized
	return isend && first !== -1 && first < end ? first : -1;
}

exports.restore = async function(filename, target, filter) {

	var stream = typeof(filename) === 'string' ? F.Fs.createReadStream(filename, { highWaterMark: 256 * 1024 }) : filename;
	var root = F.Path.resolve(target);
	var rootdir = root.endsWith(F.Path.sep) ? root : (root + F.Path.sep);
	var output = { files: 0, size: 0, path: target, skipped: [] };
	var directories = new Set();
	var pending = new Map();
	var data = null;
	var item = null;
	var current = null; // currently processed big file
	var error = '';

	var skip = function(name, err) {
		if (!error)
			error = name + ' (' + (err.message || err) + ')';
		output.skipped.push(name);
	};

	var mkdir = async function(path) {
		if (!directories.has(path)) {
			await F.FsPromises.mkdir(path, { recursive: true });
			directories.add(path);
		}
	};

	var prepare = async function(name, isdirectory) {

		var path = F.Path.join(root, name);

		// Paths like "/../file.txt"
		if (path !== root && !path.startsWith(rootdir)) {
			skip(name, 'Invalid path');
			return null;
		}

		if (isdirectory) {
			if (!directories.has(path) && (!filter || filter(name, true) !== false)) {
				try {
					await mkdir(path);
				} catch (e) {
					skip(name, e);
				}
			}
			return null;
		}

		var newname = filter ? filter(name, false) : null;
		if (newname != null && !newname)
			return null;

		if (typeof(newname) === 'string')
			path = F.Path.join(root, newname);

		// The same file again
		await pending.get(path);
		return path;
	};

	var saved = function(size) {
		output.files++;
		output.size += size;
	};

	var savesmall = async function(name, path, value) {
		try {
			var body = await new Promise((resolve, reject) => F.Zlib.gunzip(value, (err, body) => err ? reject(err) : resolve(body)));
			await mkdir(F.Path.dirname(path));
			await F.FsPromises.writeFile(path, body);
			saved(body.length);
		} catch (e) {
			skip(name, e);
		}
		pending.delete(path);
	};

	var savebig = async function(name, path) {

		var obj = {};
		var opened = false;

		try {
			await mkdir(F.Path.dirname(path));
		} catch (e) {
			skip(name, e);
			return obj;
		}

		obj.gunzip = F.Zlib.createGunzip();
		obj.writer = F.Fs.createWriteStream(path);
		obj.writer.on('open', () => opened = true);
		obj.promise = new Promise(function(resolve) {
			F.Stream.pipeline(obj.gunzip, obj.writer, function(err) {
				obj.finished = true;
				if (err) {
					skip(name, err);
					// Removes an incomplete file
					opened ? F.Fs.unlink(path, resolve) : resolve();
				} else {
					saved(obj.writer.bytesWritten);
					resolve();
				}
			});
		});

		return obj;
	};

	var write = async function(obj, value) {
		if (obj.gunzip && !obj.finished && value.length && !obj.gunzip.write(value))
			await Promise.race([obj.promise, new Promise(resolve => obj.gunzip.once('drain', resolve))]);
	};

	var end = async function(obj) {
		if (obj.gunzip) {
			!obj.finished && obj.gunzip.end();
			await obj.promise;
		}
	};

	var decode = (beg, end) => Buffer.from(data.toString('latin1', beg, end), 'base64');

	// Returns "false" if more data are needed
	var parse = async function(isend) {

		var index = data.indexOf(10);
		var isline = index !== -1;

		if (!isline)
			index = data.length;

		// Next part of the big file
		if (current) {

			if (isline || isend) {
				await write(current, decode(0, index));
				await end(current);
				current = null;
				data = data.subarray(index + 1);
				return true;
			}

			index -= index % 4;
			await write(current, decode(0, index));
			data = data.subarray(index);
			return false;
		}

		if (item === null) {

			let separator = restoreseparator(data, index, isline || isend);
			if (separator === -1) {

				if (isline || isend) {
					if (data.toString('utf8', 0, index).trim())
						throw new Error('Invalid backup');
					data = data.subarray(index + 1);
					return true;
				}

				if (data.length > HEADER)
					throw new Error('Invalid backup');

				return false;
			}

			item = data.toString('utf8', 0, separator).trim();
			data = data.subarray(separator + (data[separator + 1] === 32 ? 2 : 1));
			return true;
		}

		if (!isline && !isend && data.length < LIMIT)
			return false;

		let name = item;
		let isdirectory = data[0] === 35;
		let path = await prepare(name, isdirectory);

		item = null;

		if (isline || isend) {

			if (path) {

				let value = decode(0, index);

				// The end of GZIP contains a size of the decompressed content
				if (value.length < 4 || value.readUInt32LE(value.length - 4) < LIMIT * 8) {
					pending.set(path, savesmall(name, path, value));
					if (pending.size >= THREADS)
						await Promise.race(pending.values());
				} else {
					let obj = await savebig(name, path);
					await write(obj, value);
					await end(obj);
				}
			}

			data = data.subarray(index + 1);
			return true;
		}

		// Skipped files are only read
		current = path ? await savebig(name, path) : {};
		return true;
	};

	try {

		for await (let chunk of stream) {

			if (typeof(chunk) === 'string')
				chunk = Buffer.from(chunk);

			data = data && data.length ? Buffer.concat([data, chunk]) : chunk;
			while (data.length && await parse(false));
		}

		while (data && data.length && await parse(true));

		if (item !== null)
			throw new Error('Invalid backup');

	} finally {
		current && await end(current);
		await Promise.all(pending.values());
	}

	if (error) {
		let err = new Error('Restore failed for ' + output.skipped.length + ' item(s): ' + error);
		err.response = output;
		throw err;
	}

	return output;
};

// Reads a list of files, rejected directories are not read
async function backupfiles(root, files, own, filter) {

	var output = new Set();
	var skipped = [];

	var skip = function(name, err) {
		F.error(err, 'F.backup()', name);
		skipped.push(name);
	};

	var add = function(name) {
		// The name must be on one line
		if (name.includes('\n'))
			skip(name, new Error('Invalid name'));
		else if (!own.has(name) && (!filter || filter(name, false)))
			output.add(name);
	};

	files = files.slice(0).sort(function(a, b) {
		let ac = a.split('/').length;
		let bc = b.split('/').length;
		return ac === bc ? a.localeCompare(b) : (ac - bc);
	});

	for (let item of files) {

		if (F.is)
			item = item.replace(/\\/g, '/');

		// Paths like "./dir" or "../dir" can't leave the main directory
		item = F.Path.posix.normalize('/' + item);

		if (item.toLowerCase().split('/').some(name => IGNORE.has(name)))
			continue;

		let stats;

		try {
			stats = await F.FsPromises.stat(F.Path.join(root, item));
		} catch (e) {
			// The main directory
			if (item === '/')
				throw e;
			skip(item, e);
			continue;
		}

		if (item === '/' && !stats.isDirectory())
			throw new Error('The source is not a directory');

		if (stats.isFile()) {
			add(item);
			continue;
		}

		if (!stats.isDirectory())
			continue;

		if (item[item.length - 1] !== '/')
			item += '/';

		if (filter && !filter(item, true))
			continue;

		let directories = [item];
		let list = [];

		for (let i = 0; i < directories.length; i++) {

			let dir = directories[i];
			let entries;

			try {
				entries = await F.FsPromises.readdir(F.Path.join(root, dir), { withFileTypes: true });
			} catch (e) {
				skip(dir, e);
				continue;
			}

			// Node.js and Bun return a different order
			entries.sort((a, b) => a.name < b.name ? -1 : 1);

			for (let entry of entries) {

				if (IGNORE.has(entry.name.toLowerCase()))
					continue;

				let name = dir + entry.name;
				let type = entry;

				if (entry.isSymbolicLink()) {
					try {
						let path = F.Path.join(root, name);
						type = await F.FsPromises.stat(path);
						if (type.isDirectory()) {
							// A link to its own parent directory would be endless
							let parent = await F.FsPromises.realpath(F.Path.dirname(path));
							let link = await F.FsPromises.realpath(path);
							if ((parent + F.Path.sep).startsWith(link.endsWith(F.Path.sep) ? link : (link + F.Path.sep)))
								continue;
						}
					} catch (e) {
						skip(name, e);
						continue;
					}
				}

				if (type.isDirectory()) {
					name += '/';
					if (name.includes('\n'))
						skip(name, new Error('Invalid name'));
					else if (!filter || filter(name, true)) {
						directories.push(name);
						output.add(name);
					}
				} else if (type.isFile())
					list.push(name);
			}
		}

		for (let name of list)
			add(name);
	}

	return { files: output, skipped: skipped };
}

// Small files are loaded in advance, big files are only checked
async function backupload(root, name) {

	var obj = { name: name };

	if (name[name.length - 1] === '/') {
		obj.value = '#';
		return obj;
	}

	try {
		obj.path = F.Path.join(root, name);
		var stats = await F.FsPromises.stat(obj.path);
		if (stats.size < LIMIT) {
			let body = await F.FsPromises.readFile(obj.path);
			body = await new Promise((resolve, reject) => F.Zlib.gzip(body, GZIP, (err, body) => err ? reject(err) : resolve(body)));
			obj.value = body.toString('base64');
		} else {
			obj.size = stats.size;
			await F.FsPromises.access(obj.path, F.Fs.constants.R_OK);
		}
	} catch (e) {
		obj.error = e;
	}

	return obj;
}

exports.backup = async function(filename, files, filter) {

	var isfile = typeof(filename) === 'string';
	var root = F.Path.resolve(files instanceof Array ? F.path.root() : files);
	var target = isfile ? filename : typeof(filename.path) === 'string' ? filename.path : null;
	var own = new Set();
	var writer = filename;
	var temporary = null;
	var finished = false;
	var closed = false;
	var error = null;
	var wakeup = null;
	var output = { filename: filename, files: 0, size: 0, skipped: null };

	if (isfile) {
		// The previous backup is replaced when the new one is complete
		let stats = await F.FsPromises.stat(filename).catch(NOOP);
		if (!stats || stats.isFile())
			temporary = filename + '.' + process.pid + (COUNTER++) + '.tmp';
		writer = F.Fs.createWriteStream(temporary || filename);
	}

	var onevent = function(err) {
		if (err && !error)
			error = err;
		if (wakeup) {
			wakeup();
			wakeup = null;
		}
	};

	var wait = async function() {
		if (!error)
			await new Promise(resolve => wakeup = resolve);
		if (error)
			throw error;
	};

	var write = function(value) {

		if (error)
			throw error;

		output.size += Buffer.byteLength(value);

		// Waits for a slow target
		if (!writer.write(value, 'utf8'))
			return wait();
	};

	writer.on('error', onevent);
	writer.on('drain', () => onevent());
	writer.on('close', function() {
		closed = true;
		onevent(finished ? null : new Error('Target is closed'));
	});
	writer.on('finish', function() {
		finished = true;
		!isfile && onevent();
	});

	try {

		if (target) {
			// The backup can't contain itself
			let dir = await F.FsPromises.realpath(F.Path.dirname(F.Path.resolve(target)));
			let rootdir = await F.FsPromises.realpath(root);
			for (let path of [target, temporary]) {
				if (path)
					own.add('/' + F.Path.relative(rootdir, F.Path.join(dir, F.Path.basename(path))).replace(/\\/g, '/'));
			}
		}

		let list = await backupfiles(root, files instanceof Array ? files : [''], own, filter);
		let iterator = list.files.values();
		let queue = [];

		output.skipped = list.skipped;

		while (true) {

			while (queue.length < THREADS) {
				let name = iterator.next();
				if (name.done)
					break;
				queue.push(backupload(root, name.value));
			}

			if (!queue.length)
				break;

			let item = await queue.shift();
			let begin = item.name.padEnd(100) + ': ';

			if (item.value) {
				await write(begin + item.value + '\n');
				if (item.value !== '#')
					output.files++;
				continue;
			}

			if (!item.error) {

				// The file can still grow (e.g. logs), so it's read only to the known size
				let reader = F.Fs.createReadStream(item.path, { end: item.size - 1 });
				let gzip = F.Zlib.createGzip(GZIP);
				let data = null;

				reader.on('error', err => gzip.destroy(err));
				reader.pipe(gzip);

				try {
					for await (let chunk of gzip) {

						if (begin) {
							await write(begin);
							begin = null;
						}

						if (data && data.length)
							chunk = Buffer.concat([data, chunk]);

						let length = chunk.length - (chunk.length % 3);
						data = chunk.subarray(length);
						length && await write(chunk.toString('base64', 0, length));
					}
				} catch (e) {
					// A part of the file is already written
					if (!begin)
						throw e;
					item.error = e;
				} finally {
					reader.destroy();
				}

				if (!item.error) {
					await write(data.toString('base64') + '\n');
					output.files++;
				}
			}

			if (item.error) {
				F.error(item.error, 'F.backup()', item.name);
				output.skipped.push(item.name);
			}
		}

		writer.end();
		await wait();

		if (temporary)
			await F.FsPromises.rename(temporary, filename);

	} catch (e) {
		if (isfile) {
			// The file can be still opening, it would be created after the removing
			if (!closed) {
				writer.destroy();
				await new Promise(resolve => writer.on('close', resolve));
			}
			temporary && await F.FsPromises.unlink(temporary).catch(NOOP);
		}
		throw e;
	}

	return output;
};
