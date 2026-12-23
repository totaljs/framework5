// FileStorage
// The MIT License
// Copyright 2016-2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const IMAGES = { jpg: 1, png: 1, gif: 1, svg: 1, jpeg: 1, heic: 1, heif: 1, webp: 1, tiff: 1, bmp: 1 };
const HEADERSIZE = 2000;
const MKDIR = { recursive: true };
const READDIR = { withFileTypes: true };
const GZIP_FILE = { memLevel: 9 };

const REG_CLEAN = /^[\s]+|[\s]+$/g;

const ERR_ID = 'Invalid file ID';
const ERR_INVALID = 'Invalid file';
const ERR_HEADER = 'Too large meta data of the file (a header with "name" and "custom" can have max. ' + HEADERSIZE + ' bytes)';

// Max. count of changes in one batch of the log
const LOGLIMIT = 500;

var CONCAT = [null, null];
var TMPCOUNTER = 0;

// The ID is a part of the filename: with a path separator it could point to a file out of the storage
// It returns "true" when the ID is refused
function invalidid(id, callback) {
	id = id == null ? '' : (id + '');
	if (id && id.indexOf('/') === -1 && id.indexOf('\\') === -1 && id.indexOf('\0') === -1)
		return false;
	callback && setImmediate(callback, new Error(ERR_ID));
	return true;
}

// Creates a header of the file, it returns "null" when the meta data is larger than the header
function makeheader(meta) {
	var json = JSON.stringify(meta);
	if (Buffer.byteLength(json) > HEADERSIZE)
		return null;
	var header = Buffer.alloc(HEADERSIZE, ' ');
	header.write(json);
	return header;
}

function FileStorage(name, directory) {

	var t = this;

	t.name = name;

	// t.directory = directory;
	// t.logger = directory + '/files.log';

	t.cache = {};
	t.total = 0;
	t.size = 0;
	t.ext = '.file';
	t.pause = false;

	// Changes of the log
	t.logpending = new Map();
	t.logbusy = false;
	t.loglock = false;

	t.retrysave = function(id, name, filename, callback, custom, expire, headers) {
		t._save(id, name, filename, callback, custom, expire, headers);
	};

	t.retryread = function(id, callback, nostream) {
		t._read(id, callback, nostream);
	};

	t.storage(directory);
}

const FP = FileStorage.prototype;

FP.storage = function(value) {
	var self = this;
	self.cache = {};
	self.directory = value;
	self.logger = F.Path.join(value, 'files.log');
	return self;
};

FP.count = function(callback) {
	var self = this;
	if (callback)
		return self._count(callback);
	else
		return new Promise((resolve, reject) => self._count((err, res) => err ? reject(err) : resolve(res)));
};

FP._count = function(callback) {
	var self = this;
	var table = 'nosql/' + self.logger;
	DATA.scalar(table, 'sum', 'size').callback(function(err, sum) {

		if (err) {
			callback(err);
			return;
		}

		DATA.count(table).callback(function(err, count) {

			if (err) {
				callback(err);
				return;
			}

			self.size = (sum && sum.value) || 0;
			self.total = (count && count.count) || 0;
			callback(null, { size: self.size, count: self.total });
		});
	});
	return self;
};

// Writes a change to the log
// meta {Object} a new record, "null" removes the record
// replace {Boolean} the log can contain a previous record of the ID
// Changes are written one after another through NoSQL, so they can't overwrite each other
FP.log = function(id, meta, replace) {
	var self = this;
	var prev = self.logpending.get(id);
	self.logpending.set(id, { meta: meta, replace: replace || !meta || (prev ? prev.replace : false) });
	self.logflush();
};

FP.logflush = function() {

	var self = this;

	if (self.logbusy || self.loglock || !self.logpending.size)
		return;

	self.logbusy = true;

	var db = NOSQL(self.logger);
	var remove = [];
	var insert = [];
	var count = 0;

	for (let [key, item] of self.logpending) {

		self.logpending.delete(key);

		item.replace && remove.push(key);
		item.meta && insert.push(item.meta);

		if (++count === LOGLIMIT)
			break;
	}

	var done = function() {
		self.logbusy = false;
		self.logflush();
	};

	var append = function() {
		if (insert.length)
			insert.wait((meta, next) => db.insert(meta).callback(() => next()), done, insert.length);
		else
			done();
	};

	if (remove.length)
		db.remove().in('id', remove).callback(append);
	else
		append();
};

// Updates counters, "prev" is a size of the replaced/removed file (with the header) or "null"
FP.recount = function(size, prev) {
	var self = this;
	if (size != null) {
		self.total++;
		self.size += size;
	}
	if (prev != null) {
		self.total = Math.max(0, self.total - 1);
		self.size = Math.max(0, self.size - Math.max(0, prev - HEADERSIZE));
	}
};

FP.makedirectory = function(id) {
	return F.Path.join(this.directory, F.TUtils.groupify(id));
};

FP.readfilename = function(id) {
	var self = this;
	var directory = self.makedirectory(id);
	return F.Path.join(directory, id + '.file');
};

FP.savejson = function(id, value, callback, custom, expire) {
	return this.save(id, id + '.json', Buffer.from(JSON.stringify(value), 'utf8'), callback, custom, expire);
};

FP.readjson = function(id, callback) {
	return this.read(id, function(err, meta) {

		if (err) {
			callback(err);
			return;
		}

		var buffer = [];
		meta.stream.on('data', chunk => buffer.push(chunk));
		meta.stream.on('end', function() {
			meta.stream = null;
			callback(null, Buffer.concat(buffer).toString('utf8').parseJSON(true), meta);
		});

	});
};

FP.save = FP.insert = function(id, name, filename, custom, callback, expire, headers) {
	var self = this;

	if (typeof(custom) === 'function') {
		headers = expire;
		expire = callback;
		callback = custom;
		custom = null;
	}

	if (callback)
		return self._save(id, name, filename, callback, custom, expire, headers);
	else
		return new Promise((resolve, reject) => self._save(id, name, filename, (err, res) => err ? reject(err) : resolve(res), custom, expire, headers));
};

FP._save = function(id, name, filename, callback, custom, expire, headers) {

	let self = this;

	if (invalidid(id, callback))
		return self;

	if (self.pause) {
		setTimeout(self.retrysave, 500, id, name, filename, callback, custom, expire, headers);
		return self;
	}

	if (!filename) {
		filename = name;
		name = F.TUtils.getName(name);
	}

	let directory = self.makedirectory(id);
	let filenameto = F.Path.join(directory, id + '.file');

	let index = name.lastIndexOf('/');
	if (index !== -1)
		name = name.substring(index + 1);

	if (self.cache[directory]) {
		// Check URL address
		if (typeof(filename) === 'string' && filename[0] === 'h' && filename[1] === 't' && filename[7] === '/') {
			let opt = {};
			opt.url = filename;
			opt.custom = true;
			opt.headers = headers;
			opt.callback = function(err, response) {

				if (err) {
					callback(err);
					return;
				}

				if (response.status < 400)
					self.saveforce(id, name, response.stream, filenameto, callback, custom, expire);
				else
					callback(F.TUtils.httpstatus(response.status));
			};

			F.TUtils.request(opt);
		} else
			self.saveforce(id, name, filename, filenameto, callback, custom, expire);

	} else {
		F.Fs.mkdir(directory, MKDIR, function(err) {
			if (err)
				callback(err);
			else {
				self.cache[directory] = 1;
				if (typeof(filename) === 'string' && filename[0] === 'h' && filename[1] === 't' && filename[7] === '/') {
					// URL address
					let opt = {};
					opt.url = filename;
					opt.custom = true;
					opt.headers = headers;
					opt.callback = function(err, response) {

						if (err) {
							callback(err);
							return;
						}

						if (response.status < 400)
							self.saveforce(id, name, response.stream, filenameto, callback, custom, expire);
						else
							callback(F.TUtils.httpstatus(response.status));
					};
					F.TUtils.request(opt);
				} else
					self.saveforce(id, name, filename, filenameto, callback, custom, expire);
			}
		});
	}

	return self;
};

FP.saveforce = function(id, name, filename, filenameto, callback, custom, expire) {

	if (!callback)
		callback = NOOP;

	F.stats.performance.open++;

	var isbuffer = filename instanceof Buffer;
	var self = this;
	var reader = isbuffer ? null : filename instanceof F.Stream.Readable ? filename : F.Fs.createReadStream(filename);

	// The content is written to a temporary file which is renamed when it's complete:
	// a reader never sees an incomplete file and a failed save keeps the previous file
	var filenametmp = filenameto + '.' + process.pid + '_' + (TMPCOUNTER++) + '.tmp';
	var ext = F.TUtils.getExtension(name);
	var meta = { name: name, size: 0, ext: ext, custom: custom, type: F.TUtils.contentTypes[ext] };
	var tmp;

	if (IMAGES[meta.ext]) {
		if (isbuffer) {
			switch (meta.ext) {
				case 'gif':
					tmp = F.TImages.measureGIF(filename);
					break;
				case 'png':
					tmp = F.TImages.measurePNG(filename);
					break;
				case 'jpg':
				case 'jpeg':
					tmp = F.TImages.measureJPG(filename);
					break;
				case 'svg':
					tmp = F.TImages.measureSVG(filename);
					break;
			}
		} else {
			reader.once('data', function(buffer) {
				switch (meta.ext) {
					case 'gif':
						tmp = F.TImages.measureGIF(buffer);
						break;
					case 'png':
						tmp = F.TImages.measurePNG(buffer);
						break;
					case 'jpg':
					case 'jpeg':
						tmp = F.TImages.measureJPG(buffer);
						break;
					case 'svg':
						tmp = F.TImages.measureSVG(buffer);
						break;
				}
			});
		}
	}

	var fail = function(err) {
		F.Fs.unlink(filenametmp, () => callback(err));
	};

	// Creates a header, the size of the content must be known
	var prepare = function(size) {

		if (tmp) {
			meta.width = tmp.width;
			meta.height = tmp.height;
		}

		meta.size = size;
		meta.date = NOW = new Date();

		if (expire)
			meta.expire = NOW.add(expire);

		if (meta.name.length > 250)
			meta.name = meta.name.substring(0, 250);

		return makeheader(meta);
	};

	// Closes the complete temporary file and replaces the current file
	var finish = function(fd, err) {
		F.Fs.close(fd, function() {

			if (err) {
				fail(err);
				return;
			}

			F.Fs.lstat(filenameto, function(err, prev) {
				F.Fs.rename(filenametmp, filenameto, function(err) {

					if (err) {
						fail(err);
						return;
					}

					meta.id = id;
					self.recount(meta.size, prev ? prev.size : null);
					self.log(id, F.TUtils.clone(meta), !!prev);
					callback(null, meta);
				});
			});
		});
	};

	var header;

	if (isbuffer) {

		// The size is known, so the header is written together with the content
		header = prepare(filename.length);

		if (!header) {
			callback(new Error(ERR_HEADER));
			return;
		}

		F.Fs.open(filenametmp, 'w', function(err, fd) {

			if (err) {
				callback(err);
				return;
			}

			F.Fs.writev(fd, [header, filename], function(err, bytes) {
				if (!err && bytes < HEADERSIZE + filename.length) {
					// The system can write less data than requested
					if (bytes < HEADERSIZE)
						finish(fd, new Error('The file could not be written'));
					else
						F.Fs.writeFile(fd, filename.subarray(bytes - HEADERSIZE), err => finish(fd, err));
				} else
					finish(fd, err);
			});
		});

		return;
	}

	var writer = F.Fs.createWriteStream(filenametmp);
	writer.write(Buffer.alloc(HEADERSIZE, ' '));

	// It handles errors of both streams and calls the callback only once
	F.Stream.pipeline(reader, writer, function(err) {

		if (err) {
			fail(err);
			return;
		}

		header = prepare(writer.bytesWritten - HEADERSIZE);

		if (!header) {
			fail(new Error(ERR_HEADER));
			return;
		}

		F.Fs.open(filenametmp, 'r+', function(err, fd) {
			if (err)
				fail(err);
			else
				F.Fs.write(fd, header, 0, header.length, 0, err => finish(fd, err));
		});
	});
};

FP.read = function(id, callback, nostream) {
	var self = this;
	if (callback)
		return self._read(id, callback, nostream);
	else
		return new Promise((resolve, reject) => self._read(id, (err, res) => err ? reject(err) : resolve(res), nostream));
};

FP._read = function(id, callback, nostream) {

	var self = this;

	if (invalidid(id, callback))
		return self;

	if (self.pause) {
		setTimeout(self.retryread, 500, id, callback, nostream);
		return self;
	}

	var filename = F.Path.join(self.makedirectory(id), id + '.file');
	F.stats.performance.open++;
	F.Fs.open(filename, 'r', function(err, fd) {

		if (err) {
			callback(err);
			return;
		}

		var buffer = Buffer.alloc(HEADERSIZE);
		F.Fs.read(fd, buffer, 0, HEADERSIZE, 0, function(err) {

			if (err) {
				F.Fs.close(fd, NOOP);
				callback(err);
				return;
			}

			var str = buffer.toString('utf8').replace(REG_CLEAN, '');
			if (!str) {
				// Invalid file, reading can't remove it
				F.Fs.close(fd, NOOP);
				callback('File not found');
				return;
			}

			var meta = str.parseJSON(true);
			if (!meta) {
				F.Fs.close(fd, NOOP);
				callback('Invalid file');
				return;
			}

			meta.id = id;

			if (meta.expire && meta.expire < NOW) {
				F.Fs.close(fd, NOOP);
				callback('File is expired');
				return;
			}

			if (!nostream) {
				F.stats.performance.open++;
				meta.stream = F.Fs.createReadStream(filename, { fd: fd, start: HEADERSIZE });
				// The stream closes the descriptor
				F.cleanup(meta.stream, NOOP);
			} else
				F.Fs.close(fd, NOOP);

			callback(err, meta);
		});
	});

	return self;
};

FP.clone = function(id, newid, callback) {
	var self = this;

	if (typeof(newid) === 'function') {
		callback = newid;
		newid = null;
	}

	if (!newid)
		newid = UID();

	if (callback)
		return self._clone(id, newid, callback);
	else
		return new Promise((resolve, reject) => self._clone(id, newid, (err, res) => err ? reject(err) : resolve(res)));
};

FP._clone = function(id, newid, callback) {

	var self = this;

	if (invalidid(id, callback) || invalidid(newid, callback))
		return self;

	if (self.pause) {
		setTimeout(self._clone.bind(self), 500, id, newid, callback);
		return self;
	}

	var filename = F.Path.join(self.makedirectory(id), id + '.file');

	F.stats.performance.open++;
	F.Fs.open(filename, 'r', function(err, fd) {

		if (err) {
			callback(err);
			return;
		}

		var buffer = Buffer.alloc(HEADERSIZE);
		F.Fs.read(fd, buffer, 0, HEADERSIZE, 0, function(err) {

			if (err) {
				F.Fs.close(fd, NOOP);
				callback(err);
				return;
			}

			F.stats.performance.open++;

			var str = buffer.toString('utf8').replace(REG_CLEAN, '');
			if (!str) {
				// Invalid file, reading can't remove it
				F.Fs.close(fd, NOOP);
				callback('File not found');
				return;
			}

			var meta = str.parseJSON(true);
			if (!meta) {
				F.Fs.close(fd, NOOP);
				callback('Invalid file');
				return;
			}

			F.Fs.close(fd, NOOP);
			meta.id = newid;

			if (meta.expire && meta.expire < NOW) {
				callback('File is expired');
				return;
			}

			var directory = self.makedirectory(newid);
			var filenamenew = F.Path.join(directory, newid + '.file');

			var copy = function() {
				F.Fs.lstat(filenamenew, function(err, prev) {
					F.Fs.copyFile(filename, filenamenew, function(err) {
						if (!err) {
							self.recount(meta.size, prev ? prev.size : null);
							self.log(newid, F.TUtils.clone(meta), !!prev);
						}
						callback && callback(err, meta);
					});
				});
			};

			if (self.cache[directory]) {
				copy();
				return;
			}

			F.Fs.mkdir(directory, MKDIR, function(err) {

				if (err) {
					callback(err);
					return;
				}

				self.cache[directory] = 1;
				copy();
			});

		});
	});
};

FP.copy = function(id, path, callback) {
	var self = this;
	if (callback)
		return self._copy(id, path, callback);
	else
		return new Promise((resolve, reject) => self._copy(id, path, (err, res) => err ? reject(err) : resolve(res)));
};

FP._copy = function(id, path, callback) {

	var self = this;

	if (invalidid(id, callback))
		return self;

	if (self.pause) {
		setTimeout(self._copy.bind(self), 500, id, path, callback);
		return self;
	}

	var filename = F.Path.join(self.makedirectory(id), id + '.file');

	F.stats.performance.open++;
	F.Fs.open(filename, 'r', function(err, fd) {

		if (err) {
			callback(err);
			return;
		}

		var buffer = Buffer.alloc(HEADERSIZE);
		F.Fs.read(fd, buffer, 0, HEADERSIZE, 0, function(err) {

			if (err) {
				F.Fs.close(fd, NOOP);
				callback(err);
				return;
			}

			var str = buffer.toString('utf8').replace(REG_CLEAN, '');
			if (!str) {
				// Invalid file, reading can't remove it
				F.Fs.close(fd, NOOP);
				callback('File not found');
				return;
			}

			var meta = str.parseJSON(true);
			if (!meta) {
				F.Fs.close(fd, NOOP);
				callback('Invalid file');
				return;
			}

			meta.id = id;

			if (meta.expire && meta.expire < NOW) {
				F.Fs.close(fd, NOOP);
				callback('File is expired');
				return;
			}

			F.stats.performance.open++;

			var reader = F.Fs.createReadStream(filename, { fd: fd, start: HEADERSIZE });
			var writer = F.Fs.createWriteStream(path.includes('.') ? path : F.Path.join(path, meta.name));

			// The reader closes the descriptor
			F.Stream.pipeline(reader, writer, err => err ? callback(err) : callback(null, meta));

		});
	});
};

FP.readbuffer = function(id, callback) {
	var self = this;
	if (callback)
		return self._readbuffer(id, callback);
	else
		return new Promise((resolve, reject) => self._readbuffer(id, (err, res) => err ? reject(err) : resolve(res)));
};

FP._readbuffer = function(id, callback) {

	var self = this;

	if (invalidid(id, callback))
		return self;

	if (self.pause) {
		setTimeout(self._readbuffer.bind(self), 500, id, callback);
		return self;
	}

	var filename = F.Path.join(self.makedirectory(id), id + '.file');
	F.stats.performance.open++;

	// The whole file is needed, so it's read at once
	F.Fs.readFile(filename, function(err, buffer) {

		if (err) {
			callback(err);
			return;
		}

		var meta = buffer.toString('utf8', 0, HEADERSIZE).replace(REG_CLEAN, '').parseJSON(true);
		if (!meta) {
			callback(ERR_INVALID);
			return;
		}

		meta.id = id;

		if (meta.expire && meta.expire < NOW)
			callback('File is expired');
		else
			callback(null, buffer.subarray(HEADERSIZE), meta);
	});

	return self;
};

FP.browse = function(callback) {
	var db = NOSQL(this.logger).find();
	if (callback)
		db.main.callback = callback;
	return db;
};

FP.move = function(id, newid, callback) {
	var self = this;
	if (callback)
		return self._move(id, newid, callback);
	else
		return new Promise((resolve, reject) => self._move(id, newid, (err, res) => err ? reject(err) : resolve(res)));
};

FP._move = function(id, newid, callback) {

	var self = this;

	if (invalidid(id, callback) || invalidid(newid, callback))
		return self;
	var filename = F.Path.join(self.makedirectory(id), id + '.file');

	F.stats.performance.open++;

	F.Fs.lstat(filename, function(err) {

		if (err) {
			callback(err);
			return;
		}

		var directory = self.makedirectory(newid);
		var filenamenew = F.Path.join(directory, newid + '.file');

		var move = function() {
			F.Fs.lstat(filenamenew, function(err, prev) {
				F.Fs.rename(filename, filenamenew, function(err) {

					if (err) {
						callback && callback(err);
						return;
					}

					if (id === newid) {
						callback && callback(null);
						return;
					}

					self.recount(null, prev ? prev.size : null);

					// The log has to contain the new ID
					self.readmeta(newid, function(err, meta) {
						self.log(id, null);
						if (meta) {
							meta.id = newid;
							self.log(newid, meta, !!prev);
						}
						callback && callback(null);
					});
				});
			});
		};

		if (self.cache[directory]) {
			move();
			return;
		}

		F.Fs.mkdir(directory, MKDIR, function(err) {

			if (err) {
				callback(err);
				return;
			}

			self.cache[directory] = 1;
			move();
		});

	});

	return self;
};

FP.rename = function(id, newname, callback) {
	var self = this;
	if (callback)
		return self._rename(id, newname, callback);
	else
		return new Promise((resolve, reject) => self._rename(id, newname, (err, res) => err ? reject(err) : resolve(res)));
};

FP._rename = function(id, newname, callback) {

	var self = this;

	if (invalidid(id, callback))
		return self;
	var filename = F.Path.join(self.makedirectory(id), id + '.file');
	F.stats.performance.open++;

	F.Fs.open(filename, 'r+', function(err, fd) {

		if (err) {
			callback(err);
			return;
		}

		var buffer = Buffer.alloc(HEADERSIZE);
		F.Fs.read(fd, buffer, 0, HEADERSIZE, 0, function(err) {

			if (err) {
				F.Fs.close(fd, NOOP);
				callback(err);
				return;
			}

			var meta = buffer.toString('utf8').replace(REG_CLEAN, '').parseJSON(true);
			if (!meta) {
				F.Fs.close(fd, NOOP);
				callback(ERR_INVALID);
				return;
			}

			meta.name = newname;

			if (meta.name.length > 250)
				meta.name = meta.name.substring(0, 250);

			buffer = makeheader(meta);

			if (!buffer) {
				F.Fs.close(fd, NOOP);
				callback(new Error(ERR_HEADER));
				return;
			}

			// Update header
			F.Fs.write(fd, buffer, 0, buffer.length, 0, function(err) {
				if (err) {
					callback(err);
					F.Fs.close(fd, NOOP);
				} else {
					meta.id = id;
					self.log(id, F.TUtils.clone(meta), true);
					F.Fs.close(fd, () => callback(null, meta));
				}
			});
		});
	});

	return self;
};

FP.remove = function(id, callback) {
	var self = this;
	if (callback)
		return self._remove(id, callback);
	else
		return new Promise((resolve, reject) => self._remove(id, (err, res) => err ? reject(err) : resolve(res)));
};

FP._remove = function(id, callback) {
	var self = this;

	if (invalidid(id, callback))
		return self;
	var filename = F.Path.join(self.makedirectory(id), id + '.file');
	F.Fs.lstat(filename, function(err, prev) {
		F.Fs.unlink(filename, function(err) {
			!err && prev && self.recount(null, prev.size);
			self.log(id, null);
			callback && callback(err);
		});
	});
	return self;
};

FP.clean = function(callback) {
	var self = this;
	if (callback)
		return self._clean(callback);
	else
		return new Promise((resolve, reject) => self._clean((err, res) => err ? reject(err) : resolve(res)));
};

FP._clean = function(callback) {

	var self = this;
	var db = NOSQL(self.logger);
	var now = NOW;

	db.find().where('expire', '<', now).callback(function(err, files) {

		if (err || !files || !files.length) {
			callback && callback(err, 0);
			return;
		}

		var count = 0;

		files.wait(function(item, next) {
			self.readmeta(item.id, function(err, meta) {

				// The file was replaced: only its old record in the log is expired
				if (meta && !(meta.expire && meta.expire < now)) {
					next();
					return;
				}

				F.Fs.unlink(self.readfilename(item.id), function(err) {
					if (!err)
						count++;
					next();
				});
			});
		}, function() {
			db.remove().where('expire', '<', now).callback(function() {
				db.clean().callback(function() {
					self.count(err => callback && callback(err, count));
				});
			});
		});
	});

	return self;
};

FP.backup = function(filename, callback) {
	var self = this;
	if (callback)
		return self._backup(filename, callback);
	else
		return new Promise((resolve, reject) => self._backup(filename, (err, res) => err ? reject(err) : resolve(res)));
};

FP._backup = function(filename, callback) {

	var self = this;
	var writer = typeof(filename) === 'string' ? F.Fs.createWriteStream(filename) : filename;
	var totalsize = 0;
	var counter = 0;
	var padding = 50;

	var reader = null;
	var error = null;

	writer.on('finish', () => !error && callback && callback(null, { filename: filename, files: counter, size: totalsize }));

	writer.on('error', function(err) {
		if (!error) {
			error = err;
			reader && reader.destroy();
			callback && callback(err);
		}
	});

	F.Fs.readdir(self.directory, function(err, response) {

		if (err) {
			callback(err);
			return;
		}

		for (let dir of response) {
			if (dir.length === 4) {
				let tmp = Buffer.from(('/' + dir + '/').padRight(padding) + ': #\n', 'utf8');
				writer.write(tmp);
				totalsize += tmp.length;
			}
		}

		response.wait(function(item, next) {

			if (item.length !== 4) {
				next();
				return;
			}

			var dir = F.Path.join(self.directory, item);
			F.Fs.readdir(dir, function(err, response) {
				response.wait(function(name, next) {

					// An incomplete file
					if (name.endsWith('.tmp')) {
						next();
						return;
					}

					var filename = F.Path.join(dir, name);
					var data = Buffer.alloc(0);
					var begin = Buffer.from(('/' + F.Path.join(item, name)).padRight(padding) + ': ');
					var gzip = F.Zlib.createGzip(GZIP_FILE);

					if (error)
						return;

					reader = F.Fs.createReadStream(filename);

					// The file was removed or it can't be read
					reader.on('error', function() {
						gzip.destroy();
						setImmediate(next);
					});

					reader.pipe(gzip).on('data', function(chunk) {

						if (begin) {
							totalsize += begin.length;
							writer.write(begin);
							begin = null;
						}

						CONCAT[0] = data;
						CONCAT[1] = chunk;
						data = Buffer.concat(CONCAT);

						var remaining = data.length % 3;
						var tmp = data.toString('base64', 0, data.length - remaining);
						data = data.subarray(data.length - remaining);

						if (tmp) {
							totalsize += tmp.length;
							// The target is slower than reading: without waiting the whole storage would be in memory
							if (!writer.write(tmp, 'utf8')) {
								gzip.pause();
								writer.once('drain', () => gzip.resume());
							}
						}

					}).on('end', function() {
						let tmp = data.length ? data.toString('base64') : '';
						data.length && writer.write(tmp);
						writer.write('\n', 'utf8');
						totalsize += tmp.length + 1;
						counter++;
						setImmediate(next);
					});

				}, next);
			});

		}, () => writer.end());
	});
};

FP.restore = function(filename, callback) {
	var self = this;
	if (callback)
		return self._restore(filename, callback);
	else
		return new Promise((resolve, reject) => self._restore(filename, (err, res) => err ? reject(err) : resolve(res)));
};

FP._restore = function(filename, callback) {

	var self = this;

	// Current files can't be removed if the backup doesn't exist
	if (typeof(filename) === 'string' && !F.Fs.existsSync(filename)) {
		callback(new Error('Backup not found: ' + filename));
		return;
	}

	self.pause = true;
	self.clear(function() {
		self.pause = true;
		F.restore(filename, self.directory, function(err, meta) {
			self.cache = {};
			self.pause = false;
			callback && callback(err, meta);
		});
	});
};

FP.drop = FP.clear = function(callback) {
	var self = this;
	if (callback)
		return self._clear(callback);
	else
		return new Promise((resolve, reject) => self._clear((err, res) => err ? reject(err) : resolve(res)));
};

FP._clear = function(callback) {

	var self = this;
	var count = 0;

	self.pause = true;

	F.Fs.readdir(self.directory, function(err, response) {

		if (err) {
			self.pause = false;
			callback && callback(err);
			return;
		}

		self.logpending.clear();
		F.Fs.unlink(self.logger, NOOP);
		response.wait(function(item, next) {
			var dir = F.Path.join(self.directory, item);
			F.Fs.readdir(dir, function(err, response) {
				if (response instanceof Array) {
					count += response.length;
					response.wait((file, next) => F.Fs.unlink(F.Path.join(self.directory, item, file), next), () => F.Fs.rmdir(dir, next));
				} else
					next();
			});
		}, function() {
			F.Fs.unlink(self.logger, NOOP);
			self.pause = false;
			self.cache = {};
			self.total = 0;
			self.size = 0;
			callback && callback(null, count);
		});

	});

	return self;
};

FP.stream = function(onfile, callback, workers = 2) {

	var self = this;

	F.Fs.readdir(self.directory, READDIR, function(err, response) {

		if (err) {
			callback();
			return;
		}

		var count = 0;

		response.wait(function(item, next) {

			if (!item.isDirectory()) {
				next();
				return;
			}

			if (item.name.length !== 4) {
				next();
				return;
			}

			F.Fs.readdir(F.Path.join(self.directory, item.name), READDIR, function(err, files) {
				if (files instanceof Array) {
					files.wait(function(item, next) {

						if (!item.isFile()) {
							next();
							return;
						}

						let index = item.name.lastIndexOf('.');

						if (item.name.substring(index) !== '.file') {
							next();
							return;
						}

						let id = item.name.substring(0, index);
						self.read(id, function(err, meta) {
							if (meta) {
								meta.id = id;
								meta.index = count++;
								onfile(meta, next);
							} else
								next();
						}, true);
					}, next, workers);
				} else
					next();
			});
		}, callback);
	});

	return self;
};

FP.browse2 = function(callback) {
	var self = this;
	if (callback)
		return self._browse2(callback);
	else
		return new Promise((resolve, reject) => self._browse2((err, res) => err ? reject(err) : resolve(res)));
};

FP._browse2 = function(callback) {
	var self = this;
	var files = [];
	self.stream(function(item, next) {
		files.push(item);
		next();
	}, () => callback(null, files), 5);
	return self;
};

FP.rebuild = function(callback) {
	var self = this;
	if (callback)
		return self._rebuild(callback);
	else
		return new Promise((resolve, reject) => self._rebuild((err, res) => err ? reject(err) : resolve(res)));
};

FP._rebuild = function(callback) {

	var self = this;

	// Changes of the log wait until the new log is ready
	if (self.loglock || self.logbusy) {
		setTimeout(() => self._rebuild(callback), 100);
		return self;
	}

	self.loglock = true;

	self.browse2(function(err, files) {

		var filename = self.logger + '-rebuild';
		var builder = [];
		var size = 0;

		for (let item of files) {
			size += item.size;
			item.index = undefined;
			builder.push(JSON.stringify(item) + '\n');
		}

		var done = function(err) {

			self.loglock = false;

			// Files changed during the rebuild can be in the new log already
			for (let item of self.logpending.values())
				item.replace = true;

			self.logflush();
			callback && callback(err);
		};

		// The current log is available until the new one is complete
		F.Fs.writeFile(filename, '', function(err) {

			if (err) {
				done(err);
				return;
			}

			var error = null;

			builder.limit(500, function(items, next) {
				F.Fs.appendFile(filename, items.join(''), function(err) {
					error = error || err;
					next();
				});
			}, function() {

				if (error) {
					F.Fs.unlink(filename, () => done(error));
					return;
				}

				F.Fs.rename(filename, self.logger, function(err) {
					if (!err) {
						self.size = size;
						self.total = files.length;
					}
					done(err);
				});
			});
		});
	});

	return self;
};

FP.count2 = function(callback) {
	var self = this;
	if (callback)
		return self._count2(callback);
	else
		return new Promise((resolve, reject) => self._count2((err, res) => err ? reject(err) : resolve(res)));
};

FP._count2 = function(callback) {
	var self = this;
	var count = 0;
	F.Fs.readdir(self.directory, function(err, response) {
		response.wait(function(item, next) {
			F.Fs.readdir(F.Path.join(self.directory, item), function(err, response) {
				if (response instanceof Array)
					count += response.filter(name => !name.endsWith('.tmp')).length;
				next();
			});
		}, () => callback(null, count));
	});
	return self;
};

function jsonparser(key, value) {
	return typeof(value) === 'string' && value.isJSONDate() ? new Date(value) : value;
}

FP.readmeta = function(id, callback, keepfd) {
	var self = this;
	if (callback)
		return self._readmeta(id, callback, keepfd);
	else
		return new Promise((resolve, reject) => self._readmeta(id, (err, res) => err ? reject(err) : resolve(res), keepfd));
};

FP._readmeta = function(id, callback, keepfd) {

	var self = this;

	if (invalidid(id, callback))
		return self;
	var filename = F.Path.join(self.makedirectory(id), id + self.ext);

	F.stats.performance.open++;

	F.Fs.open(filename, function(err, fd) {

		if (err) {
			callback(err);
			return;
		}

		// The buffer doesn't need to be filled with zeros, only the read bytes are used
		var buffer = Buffer.allocUnsafe(HEADERSIZE);

		F.Fs.read(fd, buffer, 0, HEADERSIZE, 0, function(err, bytes, buffer) {

			if (err) {
				F.Fs.close(fd, NOOP);
				callback(err);
				return;
			}

			var json = buffer.toString('utf8', 0, bytes).trim();

			try {
				json = JSON.parse(json, jsonparser);
			} catch (e) {
				F.Fs.close(fd, NOOP);
				callback(e, null, filename);
				return;
			}

			if (!keepfd)
				F.Fs.close(fd, NOOP);

			callback(null, json, filename, fd);
		});

	});

	return self;
};

FP.image = function(id, callback) {
	var self = this;
	if (callback)
		return self._image(id, callback);
	else
		return new Promise((resolve, reject) => self._image(id, (err, res) => err ? reject(err) : resolve(res)));
};

FP._image = function(id, callback) {
	var self = this;
	self.readmeta(id, function(err, obj, filename, fd) {

		if (err) {
			callback(err);
			return;
		}

		var stream = F.Fs.createReadStream(filename, { fd: fd, start: HEADERSIZE });
		var image = Image.load(stream);
		callback(err, image, obj);
		F.cleanup(stream);

	}, true);

	return self;
};

FP.http = function(ctrl, opt) {

	var self = this;

	// 404 can't be cached for the URL: the ID can be in the query, "opt.check" can depend on the user and the file can be saved later
	var id = opt.id || '';

	// The file is opened only once: the descriptor used for reading of the meta data is used for reading of the content too.
	// The descriptor is closed by the stream or here (when the content isn't sent).
	self.readmeta(id, function(err, obj, filename, fd) {

		if (err || (obj.expire && obj.expire < NOW) || (opt.check && opt.check(obj) == false)) {
			fd && F.Fs.close(fd, NOOP);
			ctrl.fallback(404);
			return;
		}

		var date = obj.date ? obj.date.toUTCString() : '';
		var response = ctrl.response;

		if (!opt.download && date && ctrl.notmodified(date)) {
			F.Fs.close(fd, NOOP);
			return;
		}

		// Resized image?
		if (!DEBUG && F.temporary.path[ctrl.uri.cache]) {
			F.Fs.close(fd, NOOP);
			ctrl.resume();
			return;
		}

		if (opt.download) {
			response.headers['content-disposition'] = 'attachment; filename*=utf-8\'\'' + encodeURIComponent(opt.download === true ? obj.name : typeof(opt.download) === 'function' ? opt.download(obj.name, obj.type) : opt.download);
		} else
			response.headers['last-modified'] = date;

		if (obj.width && obj.height) {
			response.headers['x-width'] = obj.width;
			response.headers['x-height'] = obj.height;
		}

		response.headers['x-size'] = obj.size;

		if (opt.image && IMAGES[obj.ext]) {
			// The image is loaded only when it isn't in the cache
			F.Fs.close(fd, NOOP);
			var img = {};
			img.ext = obj.ext;
			img.cache = opt.cache;
			img.load = function(next) {
				F.stats.performance.open++;
				next(F.Fs.createReadStream(filename, { start: HEADERSIZE }));
			};
			img.image = opt.image;
			ctrl.image(img);
		} else {

			// An invalid range is ignored and the whole file is sent
			var range = ctrl.headers.range ? F.TUtils.httprange(ctrl.headers.range, obj.size, (1024 * 1024) * 5) : null; // 5 MB
			var head = ctrl.method === 'HEAD';
			var stream;

			// The range is out of the file
			if (range === false) {
				F.Fs.close(fd, NOOP);
				if (response.headers['last-modified'])
					delete response.headers['last-modified'];
				response.headers['content-range'] = 'bytes */' + obj.size;
				ctrl.fallback(416);
				return;
			}

			if (range) {

				var beg = range.beg;
				var end = range.end;
				var length = (end - beg) + 1;

				response.status = 206;
				response.headers['accept-ranges'] = 'bytes';

				if (!opt.download && !DEBUG && date)
					ctrl.httpcache(date);

				response.headers['content-length'] = length;
				response.headers['content-range'] = 'bytes ' + beg + '-' + end + '/' + obj.size;
				response.headers['content-type'] = obj.type;

				if (F.config.$xpoweredby)
					response.headers['x-powered-by'] = F.config.$xpoweredby;

				ctrl.res.writeHead(response.status, response.headers);

				if (head) {
					F.Fs.close(fd, NOOP);
					ctrl.res.end();
				} else {
					stream = F.Fs.createReadStream(filename, { fd: fd, start: HEADERSIZE + beg, end: end + HEADERSIZE });
					// A closed connection doesn't close the piped file
					ctrl.res.once('close', () => stream.destroy());
					stream.pipe(ctrl.res);
				}

				ctrl.free();

			} else {

				if (!opt.download && !DEBUG && date)
					ctrl.httpcache(date);

				response.headers['accept-ranges'] = 'bytes';

				// A known size: without it the response is sent in chunks ("$.stream()" removes it when the content is compressed)
				response.headers['content-length'] = obj.size;

				if (head) {
					// Only headers, the content isn't read
					F.Fs.close(fd, NOOP);
					response.headers['content-type'] = obj.type;
					ctrl.res.writeHead(response.status, response.headers);
					ctrl.res.end();
					ctrl.free();
				} else
					ctrl.stream(obj.type, F.Fs.createReadStream(filename, { fd: fd, start: HEADERSIZE }));
			}
		}

	}, true);
};

FP.readbase64 = function(id, callback) {
	var self = this;
	if (callback)
		return self._readbase64(id, callback);
	else
		return new Promise((resolve, reject) => self._readbase64(id, (err, res) => err ? reject(err) : resolve(res)));
};

FP._readbase64 = function(id, callback) {
	var self = this;
	self._readbuffer(id, (err, buffer, meta) => callback(err, buffer ? buffer.toString('base64') : null, meta));
	return self;
};

exports.create = function(name, directory) {
	if (!directory)
		directory = F.path.databases('fs-' + name + '/');
	return new FileStorage(name, directory);
};