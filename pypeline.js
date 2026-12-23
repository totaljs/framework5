'use strict';

const RESTART_DELAY = 500; // a delay before the restart, it's doubled after each next crash
const RESTART_MAXDELAY = 30000;
const RESTART_STABLE = 30000; // the counter of crashes is reset if the process runs longer
const MAX_SMALL = 65536; // bigger messages are not copied before sending

function Pypeline(filename) {

	let t = this;

	// A path to the socket, it's created again for each process
	t.socket = '';
	t.filename = filename;
	t.sockets = [];
	t.processes = [];
	t.current = 0;
	t.counter = 0;
	t.type = 'json';
	t.threads = 1;
	t.pending = [];
	t.crashes = 0;
	t.closed = false;

	// this.server {Server}
	// this.process {ChildProcess}
	// this.timeout {Timer} waiting for the restart

}

Pypeline.prototype.init = function() {

	let t = this;

	if (t.closed || t.process || t.server)
		return;

	if (t.socket === null) {
		console.log('Pypeline created:', t.name);
		t.run();
		return;
	}

	t.listen(function() {
		console.log('Pypeline connected:', t.name);
		t.spawn();
	});
};

// Internal: reports an error, it can't stop the application
Pypeline.prototype.error = function(err) {
	let t = this;
	if (t.$events && t.$events.error)
		t.emit('error', err);
	else
		F.error(err, 'Pypeline: ' + t.name);
};

// Internal: creates a socket server for one Python process
Pypeline.prototype.listen = function(callback) {

	let t = this;
	let server = Total.Net.createServer(socket => t.connect(socket));

	// Unique name, because the directory can be shared with other processes
	t.socket = PATH.tmp((F.clusterid || '') + 'pypeline_' + F.TUtils.random_text(8) + '.socket');
	t.server = server;
	t.started = Date.now();

	server.on('error', function(err) {
		if (t.server === server) {
			t.error(err);
			t.ended(1);
		}
	});

	server.listen(t.socket, () => t.server === server && callback());
};

// Internal: a new connection from Python
Pypeline.prototype.connect = function(socket) {

	let t = this;
	let chunks = [];
	let size = 0;
	let need = 4;

	t.sockets.push(socket);

	socket.on('data', function(chunk) {

		chunks.push(chunk);
		size += chunk.length;

		// The buffer is joined when the message is complete
		if (size < need)
			return;

		let buffer = chunks.length > 1 ? Buffer.concat(chunks, size) : chunk;
		let messages = [];
		let offset = 0;

		while (true) {

			need = 4;

			if (size - offset < need)
				break;

			need += buffer.readUInt32BE(offset);

			if (size - offset < need)
				break;

			messages.push(buffer.subarray(offset + 4, offset + need));
			offset += need;
		}

		size -= offset;
		chunks = size ? [buffer.subarray(offset)] : [];

		for (let data of messages) {

			// Closed or restarted in the previous message
			if (socket.destroyed)
				break;

			try {

				if (t.type === 'json')
					data = data.toString('utf8').parseJSON(true);
				else if (t.type === 'text')
					data = data.toString('utf8');

				t.emit('data', data);

			} catch (e) {
				F.error(e, 'Pypeline: ' + t.name);
			}
		}
	});

	// The end of the process is handled in the "t.spawn()" method
	socket.on('error', NOOP);

	socket.on('close', function() {
		let index = t.sockets.indexOf(socket);
		if (index !== -1)
			t.sockets.splice(index, 1);
	});

	let pending = t.pending.splice(0);
	for (let data of pending)
		t.send(data);

	t.emit('open');
};

// Internal: stops the process and removes the socket
Pypeline.prototype.clean = function(signal) {

	let t = this;
	let child = t.process;
	let server = t.server;

	t.process = null;
	t.server = null;

	if (t.timeout) {
		clearTimeout(t.timeout);
		t.timeout = null;
	}

	for (let socket of t.sockets.splice(0))
		socket.destroy();

	try {
		// It removes the file too
		server && server.close();
	} catch {}

	try {
		child && child.kill(signal);
	} catch {}
};

// Internal: it's executed from "F.exit()"
Pypeline.prototype.kill = function(signal) {

	let t = this;

	t.closed = true;
	t.clean(signal);

	let index = F.pypelines.indexOf(t);
	if (index !== -1)
		F.pypelines.splice(index, 1);
};

Pypeline.prototype.close = function() {
	let t = this;
	t.autorestart = false;
	t.pending = [];
	t.kill(9);
	return t;
};

Pypeline.prototype.send = function(data) {

	let t = this;

	if (t.closed)
		return t;

	if (t.socket === null) {
		t.error(new Error('Sending is not allowed without the socket'));
		return t;
	}

	let client = t.sockets[0];

	if (!client) {
		t.pending.push(data);
		return t;
	}

	let buffer;

	if (data instanceof Buffer)
		buffer = data;
	else
		buffer = Buffer.from(data == null ? 'null' : typeof(data) === 'object' ? JSON.stringify(data) : data.toString(), 'utf8');

	let size = Buffer.alloc(4);
	size.writeUInt32BE(buffer.length);

	if (buffer.length > MAX_SMALL) {
		client.write(size);
		client.write(buffer);
	} else
		client.write(Buffer.concat([size, buffer]));

	return t;
};

Pypeline.prototype.run = Pypeline.prototype.restart = function() {

	let t = this;

	t.closed = false;
	t.crashes = 0;
	t.start();
};

// Internal: starts a new process, the previous one is killed
Pypeline.prototype.start = function(callback) {

	let t = this;

	t.clean(9);

	if (t.socket === null) {
		t.spawn();
		callback && callback();
	} else {
		t.listen(function() {
			t.spawn();
			callback && callback();
		});
	}
};

Pypeline.prototype.spawn = function() {

	let t = this;
	let args = ['-u'];

	if (t.inline)
		args.push('-c');

	args.push(t.filename);
	t.socket && args.push(t.socket);

	let child = Total.Child.spawn('python3', args, { cwd: t.inline ? PATH.root() : Total.Path.dirname(t.filename), stdio: ['inherit', 'inherit', 'inherit'], detached: false });

	t.process = child;
	t.started = Date.now();

	if (F.pypelines.indexOf(t) === -1)
		F.pypelines.push(t);

	let done = function(code) {
		// Closed or restarted process is ignored
		if (t.process === child)
			t.ended(code);
	};

	child.on('error', function(err) {
		if (t.process === child) {
			t.error(err);
			done(1);
		}
	});

	child.on('close', (code, signal) => done(signal || code));
};

// Internal: the process ended without a request
Pypeline.prototype.ended = function(code) {

	let t = this;

	t.clean(9);

	if (t.closed)
		return;

	if (!t.autorestart || F.isexited) {
		t.kill(9);
		t.emit('close');
		return;
	}

	if (!code || Date.now() - t.started > RESTART_STABLE)
		t.crashes = 0;

	let delay = Math.min(RESTART_DELAY * Math.pow(2, t.crashes), RESTART_MAXDELAY);

	if (code) {
		t.crashes++;
		console.log('Pypeline ended unexpectedly (' + code + '), it will be started in ' + (delay / 1000) + ' s:', t.name);
	}

	t.timeout = setTimeout(function() {
		t.timeout = null;
		t.start(() => t.emit('restart'));
	}, delay);
};

exports.init = function(filename, options, inline) {

	if (!options)
		options = EMPTYOBJECT;

	let pypeline = new Pypeline(filename);
	Utils.EventEmitter2(pypeline);

	pypeline.autorestart = options.autorestart != false;
	pypeline.inline = inline;

	if (options.threads)
		pypeline.threads = options.threads;

	if (options.type)
		pypeline.type = options.type;

	if (options.socket === false)
		pypeline.socket = null;

	if (pypeline.inline) {
		setImmediate(pypeline => pypeline.init(), pypeline);
	} else {
		Total.Fs.stat(filename, function(err) {
			if (err)
				pypeline.error(err);
			else
				setImmediate(pypeline => pypeline.init(), pypeline);
		});
	}

	return pypeline;
};
