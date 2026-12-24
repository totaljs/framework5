// Total.js HTTP Server handler
// The MIT License
// Copyright 2023-2026 (c) Peter Širka <petersirka@gmail.com>

'use strict';

const REG_BLACKLIST = /,|;|\||\s/;

var blacklist = { value: '', ips: null, wildcards: null };

// Returns "true" if the IP address is a part of "CONF.$blacklist", e.g. "10.0.0.15, 192.168.1.*"
exports.isblocked = function(ip) {

	var value = F.config.$blacklist;
	if (!value || !ip)
		return false;

	if (value instanceof Array)
		value = value.join(',');

	if (blacklist.value !== value) {
		blacklist = { value: value, ips: new Set(), wildcards: [] };
		for (let item of value.split(REG_BLACKLIST)) {
			if (item) {
				if (item[item.length - 1] === '*')
					blacklist.wildcards.push(item.substring(0, item.length - 1));
				else
					blacklist.ips.add(item);
			}
		}
	}

	ip = ip.trim();

	// IPv4 address in the IPv6 format
	if (ip.startsWith('::ffff:'))
		ip = ip.substring(7);

	if (blacklist.ips.has(ip))
		return true;

	for (let item of blacklist.wildcards) {
		if (ip.startsWith(item))
			return true;
	}

	return false;
};

exports.listen = function(req, res) {

	// The process is ending, clients must use a new connection for next requests
	if (F.isexited)
		res.setHeader('Connection', 'close');

	var ctrl = new F.TController.Controller(req, res);

	// Without this the request wouldn't get any answer
	try {
		handle(ctrl);
	} catch (e) {
		error(ctrl, e);
	}
};

function error(ctrl, err) {
	F.error(err, null, ctrl.url);
	ctrl.fallback(500, err);
}

function proxyclose() {
	F.internal.proxies--;
}

function handle(ctrl) {

	// req.ip
	// req.headers
	// req.url
	// req.method
	// req.on('data', function(chunk))
	// req.destroy()

	// res.writeHead(status, headers)
	// res.pipe();
	// res.write();
	// res.end()

	F.stats.request.request++;

	if (F.paused.length) {
		ctrl.fallback(999);
		return;
	}

	if (F.config.$blacklist && exports.isblocked(ctrl.ip)) {
		F.stats.request.blocked++;
		ctrl.fallback(400, 'IP address is blocked');
		return;
	}

	if (F.config.$httpreqlimit) {
		if (F.temporary.ddos[ctrl.ip] >= F.config.$httpreqlimit) {
			F.stats.response.ddos++;
			ctrl.fallback(503);
			return;
		}
		if (F.temporary.ddos[ctrl.ip])
			F.temporary.ddos[ctrl.ip]++;
		else
			F.temporary.ddos[ctrl.ip] = 1;
	}

	if (F.routes.proxies.length && F.TRouting.lookupproxy(ctrl)) {
		// Proxies aren't in pending requests, but F.exit() must wait for them
		F.internal.proxies++;
		ctrl.res.on('close', proxyclose);
		return;
	}

	// Pending requests
	F.temporary.pending.push(ctrl);

	if (F.routes.virtual[ctrl.url]) {
		let promise = F.routes.virtual[ctrl.url](ctrl);
		promise && promise.catch && promise.catch(err => error(ctrl, err));
		return;
	}

	if (F.$events.request) {

		/*
			@Path: Framework
			@Event: ON('request', function(ctrl) { ... }); #ctrl {Controller};
			The event captures all incoming requests. The next processing can be canceled via the `ctrl.cancel()` method.
		*/
		F.emit('request', ctrl);

		if (ctrl.iscanceled)
			return;
	}

	if (ctrl.headers.origin && (F.def.onCORS || F.config.$cors)) {
		if (F.TRouting.lookupcors(ctrl))
			ctrl.$route();
	} else
		ctrl.$route();

	// stream.headers
	// stream.url

	// respond(opt);
	// opt.status = 200;
	// opt.headers = {};
	// opt.stream = '';
	// opt.end = '';

}
