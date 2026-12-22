// Total.js TMS
// The MIT License
// Copyright 2022-2026 (c) Peter Širka <petersirka@gmail.com>

const ErrorBuilder = F.TBuilders.ErrorBuilder;

// Identifiers are received from clients, so objects can't contain a prototype
const newobject = () => Object.create(null);

var Cache = {
	subscribers: newobject(),
	swatchers: newobject(),    // watchers for subscribers
	scache: newobject(),       // cache for subscribers
	pcache: newobject(),       // cache for publishers
	calls: newobject(),
	names: null,               // names with at least one subscribed client
	meta: null,                // serialized meta data for new clients
	socket: null,
	timeout: null,
	url: ''
};

exports.cache = Cache;

// The schema can be a raw JSON schema without methods
function transform(schema, data) {
	return F.TUtils.jsonschematransform.call(schema, data);
}

// Executes the call and answers max. once
function execcall(call, client, msg) {

	var done = false;
	var callback = function(err, response) {

		if (done)
			return;

		done = true;

		if (err) {
			msg.error = true;
			msg.data = err instanceof ErrorBuilder ? err.output() : [{ error: err + '' }];
		} else {
			msg.success = true;
			msg.data = response;
		}

		client.send(msg);
	};

	try {
		var response = transform(call.schema, msg.data);
		if (response.error)
			callback(response.error);
		else
			call.callback(response.response, callback, client);
	} catch (e) {
		F.error(e, 'TMS | call', msg.id);
		callback(e);
	}
}

function tmscontroller($) {

	var temporary = F.temporary;

	Cache.socket = $;
	Cache.names = null;

	$.autodestroy(function() {
		if (Cache.socket === $)
			Cache.socket = null;
	});

	$.on('close', () => Cache.names = null);

	$.on('open', function(client) {

		if (temporary.tmsblocked[client.ip] > 5) {
			client.close(4001);
			return;
		}

		if (F.config.secret_tms) {
			var token = client.headers['x-token']; // || client.query.token;
			if (token != F.config.secret_tms) {
				if (temporary.tmsblocked[client.ip])
					temporary.tmsblocked[client.ip]++;
				else
					temporary.tmsblocked[client.ip] = 1;
				client.close(4001);
				return;
			}
		}

		delete temporary.tmsblocked[client.ip];
		client.$subscribers = newobject();
		client.tmsready = true;
		refresh(client);
	});

	$.on('message', function(client, msg) {

		// msg.type {String}
		// msg.data {Object}

		var response;

		if (client.tmsready) {
			if (msg.type === 'ping') {
				msg.type = 'pong';
				client.send(msg);
			} else if (msg.type === 'subscribe' && msg.id) {
				F.stats.performance.subscribe++;
				var schema = Cache.scache[msg.id];
				if (schema) {
					response = transform(schema, msg.data);
					if (!response.error)
						F.TTMS.subscribe(msg.id, response.response, client);
				}
			} else if (msg.type === 'subscribers' && msg.subscribers instanceof Array) {
				Cache.names = null;
				client.$subscribers = newobject();
				for (let sub of msg.subscribers)
					client.$subscribers[sub] = true;
			} else if (msg.type === 'call' && Cache.calls[msg.id]) {
				F.stats.performance.call++;
				execcall(Cache.calls[msg.id], client, msg);
			} else {
				msg.error = true;
				msg.data = new ErrorBuilder().push(404).output();
				client.send(msg);
			}
		}
	});
}

exports.client = function(url, token, callback) {

	if (typeof(token) === 'function') {
		callback = token;
		token = undefined;
	}

	var client = F.TWebSocket.createclient();
	var publishers = newobject();
	var subscribers = newobject();
	var callbacks = newobject();
	var isopen = false;
	var callbackid = 0;
	var timeout;

	if (token)
		client.headers['x-token'] = token;

	client.options.reconnectserver = true;
	client.ready = false;

	// Finishes the call, the callback can be executed only once
	var finish = function(id, err, response) {
		let obj = callbacks[id];
		if (obj) {
			delete callbacks[id];
			clearTimeout(obj.timeout);
			obj.callback(err, response);
		}
	};

	var finishall = function(err) {
		for (let key in callbacks)
			setImmediate(finish, key, err);
	};

	client.on('destroy', function() {

		isopen = false;
		publishers = newobject();
		subscribers = newobject();
		finishall('TMS has been destroyed');

		timeout && clearTimeout(timeout);
		timeout = null;
	});

	client.on('close', function(e) {
		isopen = false;
		client.ready = false;

		// The answer can't be received by the next connection
		finishall('TMS is offline');

		if (callback) {
			callback(e);
			callback = null;
		}

	});

	client.on('message', function(msg) {
		if (msg.type === 'call') {
			finish(msg.callbackid, msg.error ? ErrorBuilder.assign(msg.data) : null, msg.success ? msg.data : null);
		} else if (msg.type === 'publish' && subscribers[msg.id] && publishers[msg.id]) {
			var err = new ErrorBuilder();
			var data = F.TJSONSchema.transform(publishers[msg.id], err, msg.data, true);
			if (data) {
				for (let fn of subscribers[msg.id])
					fn(data);
			}
		} else if (msg.type === 'meta') {
			publishers = newobject();
			for (let item of msg.publish)
				publishers[item.id] = item.schema;
			sync_subscribers();
			isopen = true;
			client.ready = true;
			client.meta = msg;
			if (callback) {
				setImmediate(callback, null, client, client.meta);
				callback = null;
			}
			client.emit('meta', msg);
			client.emit('ready');
		}
	});

	var timeouthandler = id => finish(id, '408: Timeout');

	client.call = function(name, data, callback, timeout) {
		if (callback)
			client.$call(name, data, callback, timeout);
		else
			return new Promise((resolve, reject) => client.$call(name, data, (err, res) => err ? reject(err) : resolve(res), timeout));
	};

	client.$call = function(name, data, callback, timeout) {
		if (isopen) {
			let key = (callbackid++) + '';
			let obj = {};
			obj.callback = callback;
			obj.timeout = setTimeout(timeouthandler, timeout || 10000, key);
			callbacks[key] = obj;
			client.send({ type: 'call', id: name, data: data, callbackid: key });
		} else
			callback('TMS is offline');
	};

	client.subscribe = function(name, callback) {
		timeout && clearTimeout(timeout);
		timeout = setTimeout(sync_subscribers, 30, true);
		if (subscribers[name])
			subscribers[name].push(callback);
		else
			subscribers[name] = [callback];
	};

	client.publish = function(name, data) {
		isopen && client.send({ type: 'subscribe', id: name, data: data });
	};

	var sync_subscribers = function(force) {
		timeout && clearTimeout(timeout);
		timeout = null;
		let keys = Object.keys(subscribers);
		if (force || keys.length)
			client.send({ type: 'subscribers', subscribers: keys });
	};

	client.connect(url.replace(/^http/, 'ws'));
	return client;
};

function refresh(client) {

	if (!client)
		Cache.meta = null;

	if (Cache.socket) {

		// Clients receive the same data, so they are serialized only once
		if (client && Cache.meta) {
			client.send(Cache.meta, true);
			return;
		}

		var subscribed = [];
		var published = [];

		for (let key in Cache.pcache)
			published.push({ id: key, schema: Cache.pcache[key] });

		for (let key in Cache.scache)
			subscribed.push({ id: key, schema: Cache.scache[key] });

		var calls = [];
		for (let key in Cache.calls)
			calls.push({ id: key, schema: Cache.calls[key].schema });

		var msg = { type: 'meta', name: F.config.name, subscribe: subscribed, publish: published, subscribers: Object.keys(Cache.subscribers), call: calls };
		if (client) {
			Cache.meta = JSON.stringify(msg);
			client.send(Cache.meta, true);
		} else
			Cache.socket.send(msg, client => client.tmsready);
	}
}

exports.refresh = function() {
	Cache.meta = null;
	Cache.timeout && clearTimeout(Cache.timeout);
	Cache.timeout = setTimeout(refresh, 500);
};

exports.newpublish = function(name, schema) {

	if (schema == null) {
		delete Cache.pcache[name];
		exports.refresh();
		return;
	}

	Cache.pcache[name] = F.TUtils.jsonschema(schema);
	exports.refresh();
};

exports.newcall = function(name, schema, callback) {

	if (schema == null) {
		delete Cache.calls[name];
		exports.refresh();
		return;
	}

	if (!callback)
		callback = (data, callback, client) => F.action(schema, data, client).callback(callback);

	let obj = {};
	obj.schema = F.TUtils.jsonschema(schema);
	obj.callback = callback;
	Cache.calls[name] = obj;
	exports.refresh();
};

exports.newsubscribe = function(name, schema, callback) {

	if (typeof(schema) === 'function') {
		callback = schema;
		schema = null;
	}

	if (schema)
		Cache.scache[name] = F.TUtils.jsonschema(schema);
	else
		delete Cache.scache[name];

	callback && exports.subscribe(name, callback);
	exports.refresh();

};

// Returns "true" if some client subscribes the name
exports.subscribed = function(name) {

	if (!Cache.socket)
		return false;

	// The list is cleaned when a client is changed
	if (!Cache.names) {
		Cache.names = newobject();
		for (let key in Cache.socket.connections) {
			let client = Cache.socket.connections[key];
			if (client.tmsready) {
				for (let id in client.$subscribers)
					Cache.names[id] = true;
			}
		}
	}

	return Cache.names[name] === true;
};

// Sends data to subscribed clients without checking of the publisher
exports.send = function(name, value) {
	Cache.socket.send({ type: 'publish', id: name, data: value }, client => client.tmsready && client.$subscribers[name]);
};

exports.publish = function(name, value) {
	if (Cache.socket && Cache.pcache[name]) {
		F.stats.performance.publish++;
		exports.subscribed(name) && exports.send(name, value);
	}
};

exports.subscribe = function(name, callback, client) {
	if (client) {
		var arr = Cache.swatchers[name];
		if (arr) {
			for (let fn of arr)
				fn(callback, client);
		}
	} else {
		if (Cache.swatchers[name])
			Cache.swatchers[name].push(callback);
		else
			Cache.swatchers[name] = [callback];
		Cache.subscribers[name] = 1;
		exports.refresh();
	}
};

exports.unsubscribe = function(name, callback) {
	if (Cache.swatchers[name]) {
		exports.refresh();
		if (callback) {
			let index = Cache.swatchers[name].indexOf(callback);
			if (index !== -1)
				Cache.swatchers[name].splice(index, 1);
			if (!Cache.swatchers[name].length)
				delete Cache.swatchers[name];
			if (Cache.swatchers[name])
				Cache.subscribers[name] = 1;
			else
				delete Cache.subscribers[name];
			return index !== -1;
		} else {
			delete Cache.swatchers[name];
			delete Cache.subscribers[name];
			return true;
		}
	}
	return false;
};

F.on('$tms', function() {

	var endpoint = F.config.$tmsurl;

	// The name of the app could be changed
	Cache.meta = null;
	var is = Cache.url !== endpoint;

	if ((is || !F.config.$tms) && Cache.route) {
		Cache.route.remove();
		Cache.route = null;
	}

	if ((is && endpoint && F.config.$tms) || (endpoint && F.config.$tms && !Cache.route))
		Cache.route = F.route('SOCKET ' + endpoint, tmscontroller, F.config.$tmsmaxsize * 1024);

	Cache.url = endpoint;

	if (endpoint && Cache.token !== F.config.secret_tms) {
		Cache.token = F.config.secret_tms;
		Cache.socket && Cache.socket.close(1000, 'Changed TMS secret');
	}

});
