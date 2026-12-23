const GROWTHFACTOR = 8;
const PAGING = '1.2.840.113556.1.4.319'; // Simple Paged Results
const PAGESIZE = 1000; // Active Directory returns max. 1000 entries in one response
const TIMEOUT = 30000;

const PROTOCOL = {
	// Misc
	LDAP_VERSION_3: 0x03,
	LBER_SET: 0x31,
	LDAP_CONTROLS: 0xa0,

	// Search
	SCOPE_BASE_OBJECT: 0,
	SCOPE_ONE_LEVEL: 1,
	SCOPE_SUBTREE: 2,

	NEVER_DEREF_ALIASES: 0,
	DEREF_IN_SEARCHING: 1,
	DEREF_BASE_OBJECT: 2,
	DEREF_ALWAYS: 3,

	FILTER_AND: 0xa0,
	FILTER_OR: 0xa1,
	FILTER_NOT: 0xa2,
	FILTER_EQUALITY: 0xa3,
	FILTER_SUBSTRINGS: 0xa4,
	FILTER_GE: 0xa5,
	FILTER_LE: 0xa6,
	FILTER_PRESENT: 0x87,
	FILTER_APPROX: 0xa8,
	FILTER_EXT: 0xa9,

	// Protocol Operations
	LDAP_REQ_BIND: 0x60,
	LDAP_REQ_UNBIND: 0x42,
	LDAP_REQ_SEARCH: 0x63,
	LDAP_REQ_MODIFY: 0x66,
	LDAP_REQ_ADD: 0x68,
	LDAP_REQ_DELETE: 0x4a,
	LDAP_REQ_MODRDN: 0x6c,
	LDAP_REQ_COMPARE: 0x6e,
	LDAP_REQ_ABANDON: 0x50,
	LDAP_REQ_EXTENSION: 0x77,

	LDAP_REP_BIND: 0x61,
	LDAP_REP_SEARCH_ENTRY: 0x64,
	LDAP_REP_SEARCH_REF: 0x73,
	LDAP_REP_SEARCH: 0x65,
	LDAP_REP_MODIFY: 0x67,
	LDAP_REP_ADD: 0x69,
	LDAP_REP_DELETE: 0x6b,
	LDAP_REP_MODRDN: 0x6d,
	LDAP_REP_COMPARE: 0x6f,
	LDAP_REP_EXTENSION: 0x78
};

const TYPES = {
	EOC: 0,
	Boolean: 1,
	Integer: 2,
	BitString: 3,
	OctetString: 4,
	Null: 5,
	OID: 6,
	ObjectDescriptor: 7,
	External: 8,
	Real: 9, // float
	Enumeration: 10,
	PDV: 11,
	Utf8String: 12,
	RelativeOID: 13,
	Sequence: 16,
	Set: 17,
	NumericString: 18,
	PrintableString: 19,
	T61String: 20,
	VideotexString: 21,
	IA5String: 22,
	UTCTime: 23,
	GeneralizedTime: 24,
	GraphicString: 25,
	VisibleString: 26,
	GeneralString: 28,
	UniversalString: 29,
	CharacterString: 30,
	BMPString: 31,
	Constructor: 32,
	Context: 128
};

// Reads one complete LDAP message, "end" is the end of the readable part
function Reader(buffer, offset, end) {
	var t = this;
	t.buffer = buffer;
	t.offset = offset;
	t.end = end;
	t.length = 0;
}

Reader.prototype.peek = function() {
	return this.offset < this.end ? this.buffer[this.offset] : null;
};

// Reads a tag with a length and moves the offset to the value
Reader.prototype.readsequence = function(tag) {

	var self = this;
	var type = self.peek();

	if (type === null)
		throw new Error('Unexpected end of LDAP message');

	if (tag !== undefined && tag !== type)
		throw new Error('Expected 0x' + tag.toString(16) + ': got 0x' + type.toString(16));

	var header = readheader(self.buffer, self.offset, self.end);
	if (!header || header.beg + header.length > self.end)
		throw new Error('Unexpected end of LDAP message');

	self.offset = header.beg;
	self.length = header.length;
	return type;
};

Reader.prototype.readbuffer = function(tag) {
	var self = this;
	self.readsequence(tag || TYPES.OctetString);
	var beg = self.offset;
	self.offset += self.length;
	return self.buffer.subarray(beg, self.offset);
};

Reader.prototype.readstring = function(tag) {
	return this.readbuffer(tag).toString('utf8');
};

Reader.prototype.readint = function(tag) {

	var self = this;

	self.readsequence(tag || TYPES.Integer);

	if (!self.length || self.length > 4)
		throw new Error('Invalid length of integer: ' + self.length);

	var value = self.buffer.readIntBE(self.offset, self.length);
	self.offset += self.length;
	return value;
};

Reader.prototype.readresult = function() {
	var self = this;
	var obj = {};
	obj.status = self.readint(TYPES.Enumeration);
	obj.dn = self.readstring();
	obj.error = self.readstring();
	return obj;
};

Reader.prototype.readattribute = function(attr, attributes) {

	var self = this;

	self.readsequence();

	var next = self.offset + self.length;
	var id = self.readstring();
	var type = attributes ? attributes[id] : null;
	var values = [];

	self.readsequence(PROTOCOL.LBER_SET);

	var end = self.offset + self.length;
	while (self.offset < end)
		values.push(parsevalue(id, type, self.readbuffer()));

	if (values.length)
		attr[id] = values.length > 1 ? values : values[0];

	self.offset = next;
};

Reader.prototype.readentry = function(attributes) {

	var self = this;
	var attr = {};

	// DN
	self.readstring();
	self.readsequence();

	var end = self.offset + self.length;
	while (self.offset < end)
		self.readattribute(attr, attributes);

	return attr;
};

// Returns a cookie for the next page
Reader.prototype.readcookie = function() {

	var self = this;

	if (self.peek() !== PROTOCOL.LDAP_CONTROLS)
		return null;

	self.readsequence();

	while (self.offset < self.end) {

		self.readsequence();

		var next = self.offset + self.length;
		var id = self.readstring();

		if (id === PAGING) {

			if (self.peek() === TYPES.Boolean)
				self.readbuffer(TYPES.Boolean);

			// The value is encoded in the string
			self.readsequence(TYPES.OctetString);
			self.readsequence();
			self.readint();

			var cookie = self.readbuffer();
			return cookie.length ? cookie : null;
		}

		self.offset = next;
	}

	return null;
};

function parsevalue(id, type, val) {
	switch (type) {
		case 'string':
			return val.toString('utf8');
		case 'number':
			return val.toString('utf8').parseFloat();
		case 'date':
			return val.toString('utf8').parseDate();
		case 'hex':
		case 'ascii':
		case 'base16':
		case 'base32':
		case 'base64':
		case 'utf8':
			return val.toString(type);
		case 'buffer':
		case 'binary':
			return val;
	}
	return val.toString(id === 'objectGUID' || id === 'objectSid' ? 'hex' : 'utf8');
}

// Returns null if the header is not complete
function readheader(buffer, offset, end) {

	if (end - offset < 2)
		return null;

	var length = buffer[offset + 1];
	var beg = offset + 2;

	if (length & 0x80) {

		var count = length & 0x7f;

		if (!count)
			throw new Error('Indefinite length not supported');

		if (count > 4)
			throw new Error('Encoding too long');

		if (end - beg < count)
			return null;

		length = buffer.readUIntBE(beg, count);
		beg += count;
	}

	return { beg: beg, length: length };
}

function Writer() {
	var t = this;
	t.buffer = Buffer.alloc(1024);
	t.size = t.buffer.length;
	t.offset = 0;
	t.seq = [];
}

Writer.prototype.writebyte = function(value) {
	var self = this;
	self.ensure(1);
	self.buffer[self.offset++] = value;
	return self;
};

Writer.prototype.writeint = function(value, tag) {

	var self = this;
	var sz = 4;

	if (!tag)
		tag = TYPES.Integer;

	while ((((value & 0xff800000) === 0) || ((value & 0xff800000) === 0xff800000 >> 0)) && (sz > 1)) {
		sz--;
		value <<= 8;
	}

	self.ensure(2 + sz);
	self.buffer[self.offset++] = tag;
	self.buffer[self.offset++] = sz;

	while (sz-- > 0) {
		self.buffer[self.offset++] = ((value & 0xff000000) >>> 24);
		value <<= 8;
	}

	return self;
};

Writer.prototype.writestring = function (value, tag) {
	var self = this;

	if (!tag)
		tag = TYPES.OctetString;

	var length = Buffer.byteLength(value);
	self.writebyte(tag);
	self.writelength(length);

	if (length) {
		self.ensure(length);
		self.buffer.write(value, self.offset);
		self.offset += length;
	}

	return self;
};

Writer.prototype.writelength = function (length) {
	var self = this;
	self.ensure(4);
	if (length <= 0x7f) {
		self.buffer[self.offset++] = length;
	} else if (length <= 0xff) {
		self.buffer[self.offset++] = 0x81;
		self.buffer[self.offset++] = length;
	} else if (length <= 0xffff) {
		self.buffer[self.offset++] = 0x82;
		self.buffer[self.offset++] = length >> 8;
		self.buffer[self.offset++] = length;
	} else if (length <= 0xffffff) {
		self.buffer[self.offset++] = 0x83;
		self.buffer[self.offset++] = length >> 16;
		self.buffer[self.offset++] = length >> 8;
		self.buffer[self.offset++] = length;
	} else
		throw Error('Length too long');
	return self;
};

Writer.prototype.ensure = function(length) {
	var self = this;
	if (self.size - self.offset < length) {
		var sz = self.size * GROWTHFACTOR;
		if (sz - self.offset < length)
			sz += length;
		var buf = Buffer.alloc(sz);
		self.buffer.copy(buf, 0, 0, self.offset);
		self.buffer = buf;
		self.size = sz;
	}
	return self;
};

Writer.prototype.begsequence = function(tag) {
	var self = this;

	if (!tag)
		tag = 48;

	self.writebyte(tag);
	self.seq.push(self.offset);
	self.ensure(3);
	self.offset += 3;
	return self;
};

Writer.prototype.endsequence = function() {
	var self = this;
	var seq = self.seq.pop();
	var start = seq + 3;
	var length = self.offset - start;
	if (length <= 0x7f) {
		self.shift(start, length, -2);
		self.buffer[seq] = length;
	} else if (length <= 0xff) {
		self.shift(start, length, -1);
		self.buffer[seq] = 0x81;
		self.buffer[seq + 1] = length;
	} else if (length <= 0xffff) {
		self.buffer[seq] = 0x82;
		self.buffer[seq + 1] = length >> 8;
		self.buffer[seq + 2] = length;
	} else if (length <= 0xffffff) {
		self.ensure(1);
		self.shift(start, length, 1);
		self.buffer[seq] = 0x83;
		self.buffer[seq + 1] = length >> 16;
		self.buffer[seq + 2] = length >> 8;
		self.buffer[seq + 3] = length;
	} else
		throw new Error('Sequence too long');
	return self;
};

Writer.prototype.shift = function(start, length, shift) {
	var self = this;
	self.buffer.copy(self.buffer, start + shift, start, start + length);
	self.offset += shift;
	return self;
};

Writer.prototype.output = function() {
	return this.buffer.slice(0, this.offset);
};

Writer.prototype.writeboolean = function(value, tag) {
	var self = this;
	if (!tag)
		tag = TYPES.Boolean;
	self.ensure(3);
	self.buffer[self.offset++] = tag;
	self.buffer[self.offset++] = 0x01;
	self.buffer[self.offset++] = value ? 0xff : 0x00;
	return self;
};

Writer.prototype.writeenum = function(value, tag) {
	if (!tag)
		tag = TYPES.Enumeration;
	return this.writeint(value, tag);
};

Writer.prototype.writebuffer = function(buffer, tag) {
	var self = this;
	self.writebyte(tag);
	self.writelength(buffer.length);
	self.ensure(buffer.length);
	buffer.copy(self.buffer, self.offset, 0, buffer.length);
	self.offset += buffer.length;
	return self;
};

function login(user, password) {

	var writer = new Writer();

	writer.begsequence();

	// MessageID
	writer.writeint(1);

	writer.begsequence(96);

	// version
	writer.writeint(3);

	// login
	writer.writestring(user);

	// pass
	writer.writestring(password, TYPES.Context);

	writer.endsequence();
	writer.endsequence();

	return writer.output();
}

function equality(writer, name, value) {
	writer.begsequence(PROTOCOL.FILTER_EQUALITY);
	writer.writestring(name);
	writer.writestring(value);
	writer.endsequence();
}

function search(id, dn, type, login, paging, cookie) {

	var writer = new Writer();

	// === 1: beg
	writer.begsequence();

	// MessageID
	writer.writeint(id);

	// === 2: beg
	writer.begsequence(PROTOCOL.LDAP_REQ_SEARCH);

	// keys lowercase
	writer.writestring(dn);

	writer.writeenum(PROTOCOL.SCOPE_SUBTREE);
	writer.writeenum(PROTOCOL.NEVER_DEREF_ALIASES);
	writer.writeint(0);         // size limit
	writer.writeint(10);        // time limit
	writer.writeboolean(false); // types only

	if (type === 'profile') {
		writer.begsequence(PROTOCOL.FILTER_AND);
		equality(writer, 'objectClass', 'person');
		equality(writer, 'sAMAccountName', login);
		writer.endsequence();
	} else
		equality(writer, 'objectClass', type);

	// Attributes
	writer.begsequence();
	writer.writestring('*');
	writer.endsequence();

	// === 2: end
	writer.endsequence();

	if (paging) {

		var value = new Writer();
		value.begsequence();
		value.writeint(PAGESIZE);
		value.writebuffer(cookie || Buffer.alloc(0), TYPES.OctetString);
		value.endsequence();

		// The control isn't critical, so servers without the support ignore it
		writer.begsequence(PROTOCOL.LDAP_CONTROLS);
		writer.begsequence();
		writer.writestring(PAGING);
		writer.writebuffer(value.output(), TYPES.OctetString);
		writer.endsequence();
		writer.endsequence();
	}

	// === 1: end
	writer.endsequence();

	return writer.output();
}

exports.load = function(opt, callback) {

	// opt.ldap {Object} with { host: String, port: Number, secure: Boolean, timeout: Number }
	// opt.user {String}
	// opt.password {String}
	// opt.type {String} can be: person, group, login, profile
	// opt.login {String} required for the "profile" type
	// opt.dn {String}
	// opt.noauth {Boolean} true skips auth
	// opt.timeout {Number} max. time without any response from the server in milliseconds (default: 30000)
	// opt.attributes = { prop1: 'buffer', prop2: 'hex', prop3: 'base64' }; types must be in lower-case

	if (opt.callback)
		callback = opt.callback;

	var dn = opt.dn;
	var type = opt.type;
	var profile = type === 'profile';

	if (!dn) {
		dn = opt.user;
		type = 'person';
		profile = true;
	}

	var response = [];
	var chunks = [];
	var size = 0;     // size of all chunks
	var needed = 2;   // size needed for the next parsing
	var id = 1;
	var auth = !opt.noauth;
	var finished = false;
	var meta;
	var timeout;

	var finish = function(err) {

		if (finished)
			return;

		finished = true;
		timeout && clearTimeout(timeout);
		meta && meta.close();

		// "setImmediate" separates errors in the callback from errors in the parser
		setImmediate(callback, err || null, profile ? (err ? null : (response[0] || null)) : response);
	};

	// A server can respond with "OK" to a user name with an empty password (unauthenticated bind),
	// it can't be evaluated as a successful login
	if (auth && !opt.password) {
		finish('LDAP password is empty');
		return;
	}

	var wait = function() {
		timeout && clearTimeout(timeout);
		timeout = setTimeout(finish, opt.timeout || TIMEOUT, new Error('LDAP timeout'));
	};

	var send = function(cookie) {
		meta.socket.write(search(++id, dn, type, opt.login, !profile, cookie));
	};

	var onmessage = function(reader) {

		// MessageID
		reader.readint();

		var type = reader.readsequence();
		var end = reader.offset + reader.length;
		var obj;

		switch (type) {

			case PROTOCOL.LDAP_REP_BIND:

				obj = reader.readresult();

				if (obj.status)
					finish(obj.error || ('LDAP bind error ' + obj.status));
				else if (auth) {
					auth = false;
					send();
				}

				break;

			case PROTOCOL.LDAP_REP_SEARCH_ENTRY:
				response.push(reader.readentry(opt.attributes));
				break;

			case PROTOCOL.LDAP_REP_SEARCH:

				obj = reader.readresult();

				// The profile needs the first entry only, so limits (3: time, 4: size) aren't important
				if (obj.status && !(profile && response.length && (obj.status === 3 || obj.status === 4))) {
					finish(obj.error || ('LDAP search error ' + obj.status));
					return;
				}

				reader.offset = end;

				var cookie = profile ? null : reader.readcookie();
				if (cookie)
					send(cookie);
				else
					finish();

				break;

			case PROTOCOL.LDAP_REP_EXTENSION:
				// Notice of disconnection
				obj = reader.readresult();
				finish(obj.error || ('LDAP error ' + obj.status));
				break;
		}
	};

	var ondata = function(chunk) {

		if (finished)
			return;

		wait();
		chunks.push(chunk);
		size += chunk.length;

		// Chunks are joined only if they contain at least one complete message
		if (size < needed)
			return;

		var buffer = chunks.length > 1 ? Buffer.concat(chunks, size) : chunk;
		var offset = 0;

		needed = 2;

		try {
			while (!finished && offset < size) {

				if (buffer[offset] !== 0x30)
					throw new Error('Invalid LDAP message');

				var header = readheader(buffer, offset, size);
				if (!header) {
					needed = size - offset + 1;
					break;
				}

				var end = header.beg + header.length;
				if (end > size) {
					needed = end - offset;
					break;
				}

				onmessage(new Reader(buffer, header.beg, end));
				offset = end;
			}
		} catch (e) {
			finish(e);
			return;
		}

		size -= offset;
		chunks = size ? [buffer.subarray(offset)] : [];
	};

	var ldap = Object.assign({}, opt.ldap);

	if (!ldap.port)
		ldap.port = ldap.secure || ldap.tls ? 636 : 389;

	if (!ldap.timeout)
		ldap.timeout = TIMEOUT;

	F.TUtils.connect(ldap, function(err, client) {

		if (err) {
			finish(err);
			return;
		}

		meta = client;

		var onclose = () => finish(new Error('LDAP connection closed'));

		// "connect()" removes all listeners in its own "error" handler, that's why this one must be first
		meta.socket.prependListener('error', finish);
		meta.socket2 && meta.socket1.prependListener('error', finish);
		meta.socket.on('end', onclose);
		meta.socket.on('close', onclose);
		meta.ondata(ondata);
		wait();

		try {
			if (auth)
				meta.socket.write(login(opt.user, opt.password));
			else
				send();
		} catch (e) {
			finish(e);
		}
	});
};
