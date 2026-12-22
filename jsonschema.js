// Total.js JSONSchemas
// The MIT License
// Copyright 2021-2023 (c) Peter Širka <petersirka@gmail.com>

'use strict';

require('./index');

const REG_NUMBER = /[\d,.]+/;
const REG_COLOR = /^#([A-F0-9]{3}|[A-F0-9]{6}|[A-F0-9]{8})$/i;
const REG_ICON = /^(ti|tic|far|fab|fad|fal|fas|fa)?\s(fa|ti|tic)-[a-z0-9-]+$/;
const REG_WSPACE = /\u00A0/g;

function Value() {}

function check_string(meta, error, value, errplus, path) {

	var type = typeof(value);

	if (type !== 'string')
		value = value ? (value + '') : meta.nullable ? null : '';

	if (errplus == null)
		errplus = '';

	if (value) {
		switch (meta.subtype) {
			case 'name':
				value = value.toName();
				break;
		}
	}

	if (meta.$$REQUIRED && !value) {
		error.push2(errplus + meta.$$ID, path);
		return;
	}

	if (value == null)
		return null;

	var len = value.length;

	if (meta.maxLength && len > meta.maxLength) {
		error.push2(errplus + meta.$$ID, path);
		return;
	}

	if (meta.minLength && len < meta.minLength) {
		error.push2(errplus + meta.$$ID, path);
		return;
	}

	if (value) {
		if (value.indexOf('\u00A0') !== -1)
			value = value.replace(REG_WSPACE, ' ');
		switch (meta.subtype) { 
			case 'text':
				break;
			case 'email':
			case 'email2':
				value = value.replace(/\s/g, '').toLowerCase();
				// "email2" removes the tag of the address: "name+tag@domain.com" -> "name@domain.com"
				if (meta.subtype === 'email2')
					value = value.replace(/\+[^@]*(?=@)/, '');
				if (value && !value.isEmail()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'safestring':
				value = value.trim();
				if (value && (value.isXSS() || value.isSQLInjection())) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'search':
				value = value.trim().toSearch();
				break;
			case 'phone':
				value = value.replace(/\s/g, '').toLowerCase();
				if (value && !value.isPhone()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'url':
				value = value.trim();
				if (value && !value.isURL()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'zip':
				value = value.trim();
				if (value && !value.isZIP()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'guid':
				value = value.trim();
				if (value && !value.isGUID()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				} else if (!value)
					value = null;
				break;
			case 'uid':
				value = value.trim();
				if (value && !value.isUID()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				} else if (!value)
					value = null;
				break;
			case 'ipaddress':
			case 'ip':
				value = value.trim();
				if (value && !F.Net.isIP(value)) {
					error.push2(errplus + meta.$$ID, path);
					return;
				} else if (!value)
					value = null;
				break;
			case 'json':
				value = value.trim();
				if (value && !value.isJSON()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'base64':
				value = value.trim();
				if (value && !value.isBase64()) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'datauri':
				value = value.trim();
				if (value && !value.isBase64(true)) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				value = value ? value.parseDataURI() : null;
				break;
			case 'datauri2':
				value = value.trim();
				if (value && !value.isBase64(true)) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'color':
				value = value.trim();
				if (value && !REG_COLOR.test(value)) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'icon':
				value = value.trim();
				if (value && !REG_ICON.test(value)) {
					error.push2(errplus + meta.$$ID, path);
					return;
				}
				break;
			case 'lower':
			case 'lowercase':
				value = value.trim().toLowerCase();
				break;
			case 'upper':
			case 'uppercase':
				value = value.trim().toUpperCase();
				break;
			case 'capitalize':
				value = value.trim().capitalize();
				break;
			case 'capitalize2':
				value = value.trim().capitalize(true);
				break;
			default:
				value = value.trim();
				break;
		}
	}

	if ((value || meta.$$REQUIRED) && meta.enum instanceof Array) {
		if (!meta.enum.includes(value)) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	return value;
}

function check_number(meta, error, value, errplus, path) {

	var type = typeof(value);

	if (errplus == null)
		errplus = '';

	if (type === 'string') {
		if (REG_NUMBER.test(value))
			value = value.parseFloat();
		else
			value = null;

	} else if (type !== 'number')
		value = null;

	if (meta.$$REQUIRED) {
		if (value == null) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	if (value == null)
		return;

	if (meta.multipleOf) {
		if (value % meta.multipleOf !== 0) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	if (meta.maximum != null) {
		if (value > meta.maximum) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	if (meta.exclusiveMaximum != null) {
		if (value >= meta.exclusiveMaximum) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	if (meta.minimum != null) {
		if (value < meta.minimum) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	switch (meta.subtype) {
		case 'smallint':
			if (value < -32767 || value > 32767) {
				error.push2(errplus + meta.$$ID, path);
				return;
			}
			break;
		case 'tinyint':
			if (value < 0 || value > 255) {
				error.push2(errplus + meta.$$ID, path);
				return;
			}
			break;
	}

	if (meta.exclusiveMinimum != null) {
		if (value <= meta.exclusiveMinimum) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	return value;
}

function check_boolean(meta, error, value, errplus, path) {

	var type = typeof(value);
	if (type !== 'boolean')
		value = value ? (value + '').parseBoolean() : null;

	if (meta.$$REQUIRED) {

		if (errplus == null)
			errplus = '';

		if (value == null) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	if (value != null)
		return value;
}

function check_date(meta, error, value, errplus, path) {

	if (!(value instanceof Date))
		value = value ? (value + '').parseDate() : null;

	if (value && value instanceof Date && !(value.getTime()>0))
		value = null;

	if (meta.$$REQUIRED) {

		if (errplus == null)
			errplus = '';

		if (value == null) {
			error.push2(errplus + meta.$$ID, path);
			return;
		}
	}

	return value;
}

function readdef(ref, definitions) {

	if (ref[0] === '#') {
		var tmp = ref.substring(2).split('/');
		var def = definitions[tmp[0]];
		if (def) {
			var schema = tmp[1];
			var obj = def[schema];
			if (obj) {
				if (!obj.$$ID)
					obj.$$ID = schema;
				return obj;
			}
		}
	} else
		return F.jsonschemas[ref];
}

// Checks a value of the array where each position has own type
function check_position(meta, id, error, value, definitions, path, partial) {

	meta.$$ID = id;

	if (meta.$ref) {
		var ref = typeof(meta.$ref) === 'object' ? meta.$ref : readdef(meta.$ref, definitions);
		return ref ? transform(ref, error, value, false, path, partial) : null;
	}

	switch (meta.type) {
		case 'number':
		case 'integer':
		case 'float':
		case 'decimal':
			return check_number(meta, error, value, null, path);
		case 'boolean':
		case 'bool':
			return check_boolean(meta, error, value, null, path);
		case 'date':
			return check_date(meta, error, value, null, path);
		case 'object':
			return check_object(meta, error, value, null, false, definitions, path, partial);
		case 'array':
			return check_array(meta, error, value, false, definitions, path, partial);
		default:
			return check_string(meta, error, value, null, path);
	}
}

function check_array(meta, error, value, stop, definitions, path, partial) {

	if (!(value instanceof Array)) {
		if (meta.$$REQUIRED) {
			error.push2(meta.$$ID, path);
		}
		return;
	}

	if (!value.length) {
		if (meta.$$REQUIRED) {
			error.push2(meta.$$ID, path);
			return;
		}
		return value;
	}

	var currentpath = path;
	var response;
	var tmp;

	if (meta.items instanceof Array) {

		// Each position has own type
		response = [];

		for (var i = 0; i < value.length; i++) {

			var item = meta.items[i];
			if (item) {
				var count = error.items.length;
				tmp = check_position(item, meta.$$ID, error, value[i], definitions, currentpath + '[' + i + ']', partial);
				if (tmp == null) {
					if (error.items.length === count)
						error.push2(meta.$$ID, currentpath + '[' + i + ']', i);
					return;
				}
				response.push(tmp);
			} else if (meta.additionalItems)
				response.push(value[i]);
			else {
				error.push2(meta.$$ID, currentpath, i);
				return;
			}
		}

	} else if (meta.items) {

		response = [];

		// Errors of items have the name of the array
		if (meta.items.$$ID !== meta.$$ID)
			meta.items.$$ID = meta.$$ID;

		for (var i = 0; i < value.length; i++) {
			var val = value[i];

			if (meta.items.$ref) {
				var ref = typeof(meta.items.$ref) === 'object' ? meta.items.$ref :readdef(meta.items.$ref, definitions);
				if (ref) {
					var errcount = error.items.length;
					tmp = transform(ref, error, val, false, currentpath + '[' + i + ']', partial);
					if (error.items.length !== errcount) {
						for (var j = errcount; j < error.items.length; j++)
							error.items[j].index = i;
					} else if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1))
						response.push(tmp);
					continue;
				} else
					continue;
			}


			switch (meta.items.type) {
				case 'number':
				case 'integer':
					tmp = check_number(meta.items, error, val, null, currentpath + '[' + i + ']');
					if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1))
						response.push(tmp);
					break;
				case 'boolean':
				case 'bool':
					tmp = check_boolean(meta.items, error, val, null, currentpath + '[' + i + ']');
					if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1))
						response.push(tmp);
					break;
				case 'date':
					tmp = check_date(meta.items, error, val, null, currentpath + '[' + i + ']');
					if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1))
						response.push(tmp);
					break;
				case 'object':
					var newerror = new ErrorBuilder();
					tmp = check_object(meta.items, newerror, val, null, stop, definitions, currentpath, partial);
					if (newerror.length) {
						for (var err of newerror.items)
							error.push2(meta.$$ID + '.' + err.name, err.path, i, err.error);
					} else if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1))
						response.push(tmp);
					break;
				case 'array':
					tmp = check_array(meta.items, error, val, stop, definitions, currentpath + '[' + i + ']', partial);
					if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1))
						response.push(tmp);
					break;
				case 'string':
				default:
					tmp = check_string(meta.items, error, val, null, currentpath + '[' + i + ']');
					if (tmp != null && (!meta.uniqueItems || response.indexOf(tmp) === -1)) {
						if (!tmp && meta.items.subtype === 'uid')
							tmp = null;
						response.push(tmp);
					}
					break;
			}
		}
	} else
		response = meta.uniqueItems ? [...new Set(value)] : value;

	if (!response.length && meta.$$REQUIRED) {
		error.push2(meta.$$ID, currentpath);
		return;
	}

	if (meta.minItems && response.length < meta.minItems) {
		error.push2(meta.$$ID, currentpath);
		return;
	}

	if (meta.maxItems && response.length > meta.maxItems) {
		error.push2(meta.$$ID, currentpath);
		return;
	}

	return response;
}

function check_object(meta, error, value, response, stop, definitions, path, partial) {

	if (!value || typeof(value) !== 'object') {
		if (meta.$$REQUIRED)
			error.push(meta.$$ID, path);
		return;
	}

	if (stop && error.items.length)
		return;

	if (!meta.properties)
		return value;

	if (!response)
		response = new Value();

	var count = 0;
	var tmp;

	for (var key in meta.properties) {

		var prop = meta.properties[key];

		// A property can be shared between schemas ("@name"), so the values can't be computed only once
		var required = meta.required ? meta.required.indexOf(key) !== -1 : false;
		if (prop.$$REQUIRED !== required || prop.$$ID !== key) {
			prop.$$ID = key;
			prop.$$REQUIRED = required;
		}

		if (stop && error.items.length)
			return;

		if (meta.maxProperties && count > meta.maxProperties) {
			error.push(meta.$$ID, path);
			return;
		}

		var currentpath = (path ? (path + '.') : '') + key;
		var val = value[key];

		if (partial && val === undefined)
			continue;

		switch (prop.type) {
			case 'number':
			case 'integer':
				tmp = check_number(prop, error, val, null, currentpath);
				if (tmp != null) {
					response[key] = tmp;
					count++;
				}
				break;
			case 'boolean':
			case 'bool':
				tmp = check_boolean(prop, error, val, null, currentpath);
				response[key] = tmp == true;
				count++;
				break;
			case 'date':
				tmp = check_date(prop, error, val, null, currentpath);
				response[key] = tmp;
				count++;
				break;
			case 'string':
				tmp = check_string(prop, error, val, null, currentpath);
				if (tmp == '' && prop.nullable)
					tmp = null;
				response[key] = tmp;
				count++;
				break;

			case 'object':
				if (prop.properties) {
					tmp = check_object(prop, error, val, null, null, definitions, currentpath, partial);
					if (tmp != null) {
						response[key] = tmp;
						count++;
					}
				} else {

					// A required object must be defined, an object with a schema must be really an object
					if (prop.$$REQUIRED && (prop.$ref ? (!val || typeof(val) !== 'object') : val == null)) {
						error.push2(prop.$$ID, currentpath);
						continue;
					}

					// check ref
					if (prop.$ref) {
						var ref = typeof(prop.$ref) === 'object' ? prop.$ref : readdef(prop.$ref, definitions);
						if (ref) {
							var errcount = error.items.length;
							tmp = transform(ref, error, val, false, currentpath, partial);
							if (error.items.length === errcount) {
								count++;
								response[key] = tmp;
							}
						}
						continue;
					}

					response[key] = val;
					count++;
				}
				break;
			case 'array':
				tmp = check_array(prop, error, val, null, definitions, currentpath, partial);
				if (tmp != null) {
					response[key] = tmp;
					count++;
				}
				break;
			default:
				if (prop.$ref) {
					var ref = F.jsonschemas[prop.$ref];
					if (ref) {
						tmp = check_object(ref, error, val, null, null, definitions, currentpath, partial);
						if (tmp != null) {
							response[key] = tmp;
							count++;
						} else if (prop.$$REQUIRED)
							error.push2(prop.ID, currentpath);
					} else
						error.push2(prop.ID, currentpath);
				} else {
					// String
					tmp = check_string(prop, error, val, null, currentpath);
					if (tmp != null) {
						if (!tmp && prop.subtype === 'uid')
							value = null;
						response[key] = tmp;
						count++;
					}
				}
				break;
		}
	}

	if (meta.minProperties && count < meta.minProperties) {
		error.push2(meta.$$ID, path);
		return;
	}

	if (count)
		return response;
}

function transform(meta, error, value, stop, path, partial) {

	let output;

	switch (meta.type) {
		case 'string':
			output = check_string(meta, error, value, null, path);
			break;
		case 'number':
		case 'integer':
		case 'float':
		case 'decimal':
			output = check_number(meta, error, value, null, path);
			break;
		case 'boolean':
		case 'bool':
			output = check_boolean(meta, error, value, null, path);
			break;
		case 'date':
			output = check_date(meta, error, value, null, path);
			break;
		case 'object':
			output = check_object(meta, error, value, null, stop, meta, path, partial);
			break;
		case 'array':
			output = check_array(meta, error, value, stop, meta, path, partial);
			break;
		default:
			error.push2('.type', path);
			return;
	}

	if (stop && error.length)
		return;

	// return output || {}; // It always creates an empty object, which is not expected.
	return output;
}

function register(schema) {
	if (schema.$id)
		F.jsonschemas[schema.$id] = schema;
}

exports.register = register;
exports.transform = transform;