// Total.js Markdown
// The MIT License
// Copyright 2018-2024 (c) Peter Širka <petersirka@gmail.com>

const REG_DASH = /-{2,}/g;
const REG_TAGS = /<[^>]*>/g;
const REG_EMPTYCHAR = /\s|\W/;
const REG_ICONS = /(^|[^\w]):((fab|far|fas|fal|fad|fa|ti)\s(fa|ti)-)?[a-z-]+:([^\w]|$)/g;
const REG_KEYWORDS = /\{([^{}]*)\}\(([^()]*)\)/g;
const REG_LINKEXTERNAL = /(https|http):\/\//;
const REG_FORMAT = /__.*?__|_.*?_|\*\*.*?\*\*|\*.*?\*|~~.*?~~|~.*?~/g;
const REG_ORDERED = /^[a-z|0-9]{1,3}\.\s|^(-|\*|\+)\s/i;
const REG_ORDEREDSIZE = /^\s+/;
const REG_CODE = /`[^`]*`/g;
const REG_URLIFY = /`[^`]*`|(^|(?<!\]\()\s)((?:https?:\/\/|www\.)\S+)/g;
const REG_AUTOLINK = /&lt;((?:(?!&[lg]t;).)*)&gt;/g;
const REG_IDTAGS = /<code>[^<]*<\/code>|&lt;((?:(?!&[lg]t;).)*)&gt;/g;
const REG_DOMAIN = /^[^\s/:]+\.[^\s.]/;
const REG_WHITE = /\s/;
const REG_BR = /&lt;br\s*\/?&gt;/gi;
const REG_TABLELINE = /^[\s|:-]+$/;
const REG_TOKEN = /\0(\d+)\0/g;
const REG_TASK = /\[(x|\s)\]/g;
const REG_NESTED = { '*': /(^|\W)\*\*?[^*]+\*\*?(\W|$)/, '_': /(^|\W)__?[^_]+__?(\W|$)/, '~': /(^|\W)~~?[^~]+~~?(\W|$)/ };
const REG_ENCODETAGS = /<|>/g;
const ENCODE = val => '&' + (val === '<' ? 'lt' : 'gt') + ';';
const REG_NIL = /\0/g;
const REG_QUOTE = /"/g;
const REG_LINKSAFE = /^(https?|mailto|tel):/i;
const REG_IMAGESAFE = /^data:image\//i;

// Encodes a value for a HTML attribute
function markdown_attr(value) {
	return value.indexOf('"') === -1 ? value : value.replace(REG_QUOTE, '&quot;');
}

// Returns a safe URL address for a HTML attribute: relative addresses and "http:", "https:", "mailto:", "tel:" (+ "data:image/" for images)
function markdown_url(value, image) {

	value = value.trim();

	for (var i = 0; i < value.length; i++) {

		var c = value.charCodeAt(i);

		// "/", "?", "#": a relative address without a scheme
		if (c === 47 || c === 63 || c === 35)
			break;

		// "&": an encoded char in a possible scheme
		if (c === 38)
			return '#';

		// ":" a scheme
		if (c === 58) {
			if (!REG_LINKSAFE.test(value) && (!image || !REG_IMAGESAFE.test(value)))
				return '#';
			break;
		}
	}

	return markdown_attr(value);
}

function markdown_code(value) {
	return value ? ('<code>' + value.substring(1, value.length - 1) + '</code>') : '';
}

function markdown_columns(value) {
	value = value.trim();
	return value.substring(1, value.length - (value.length > 1 && value.charAt(value.length - 1) === '|' ? 1 : 0)).split('|');
}

// The line between the head and the body: |---|:--:|
function markdown_istableline(value) {
	return REG_TABLELINE.test(value) && value.indexOf('-') !== -1;
}

function markdown_table(value, align, ishead, tokens) {

	var columns = markdown_columns(value);
	var builder = '';

	for (var i = 0; i < columns.length; i++) {
		var a = align[i];
		builder += '<' + (ishead ? 'th' : 'td') + (a && a !== 'left' ? (' class="' + a + '"') : '') + '>' + tokens_html(tokens, columns[i].trim()) + '</' + (ishead ? 'th' : 'td') + '>';
	}

	return '<tr>' + builder + '</tr>';
}

// Tokens replace generated HTML in the line: "\0index\0", so the next processing can't change it
function tokens_add(tokens, html, raw) {
	return '\0' + (tokens.push({ html: html, raw: raw }) - 1) + '\0';
}

// Returns HTML
function tokens_html(tokens, value, istask) {
	return tokens.length ? value.replace(REG_TOKEN, function(text, index) {
		var html = tokens[+index].html;
		return istask ? html.replace(REG_TASK, '&#91;$1]') : html;
	}) : value;
}

// Returns the original text (for HTML attributes)
function tokens_raw(tokens, value) {
	while (value.indexOf('\0') !== -1)
		value = value.replace(REG_TOKEN, (text, index) => tokens[+index].raw);
	return value;
}

// Returns the start tag and the end tag
function markdown_link(link, text) {

	// footnotes
	if ((/^#\d+$/).test(link)) {
		var tag = (/^\d+$/).test(text) ? 'sup' : 'span';
		return ['<' + tag + ' data-id="' + link.substring(1) + '" class="markdown-footnote">', '</' + tag + '>'];
	}

	if (link.isEmail())
		return ['<a href="mailto:' + markdown_attr(link) + '" rel="nofollow">', '</a>'];

	if (link.isPhone())
		return ['<a href="tel:' + markdown_attr(link) + '" rel="nofollow">', '</a>'];

	if (link.substring(0, 4) === 'www.')
		link = 'https://' + link;

	link = markdown_url(link);

	var nofollow = link.charAt(0) === '@' ? ' rel="nofollow"' : REG_LINKEXTERNAL.test(link) ? ' target="_blank"' : '';
	return ['<a href="' + link + '"' + nofollow + '>', '</a>'];
}

function markdown_image(text, link) {

	var responsive = 1;
	var f = text.charAt(0);

	if (f === '+') {
		responsive = 2;
		text = text.substring(1);
	} else if (f === '-') {
		// gallery
		responsive = 3;
		text = text.substring(1);
	}

	return '<img src="' + markdown_url(link, true) + '" alt="' + markdown_attr(text) + '"' + (responsive === 1 ? ' class="img-responsive"' : responsive === 3 ? ' class="markdown-gallery"' : '') + ' border="0" loading="lazy" />';
}

// <https://www.totaljs.com>, <info@totaljs.com>
function markdown_autolink(value) {

	var url;

	if (value.isEmail())
		url = 'mailto:' + value;
	else if (value.isPhone())
		url = 'tel:' + value;
	else if (REG_WHITE.test(value))
		return '';
	else if (REG_LINKSAFE.test(value))
		url = value;
	else if (REG_DOMAIN.test(value))
		url = 'http://' + value;
	else
		return '';

	return '<a href="' + markdown_url(url) + '" target="_blank">' + value + '</a>';
}

function markdown_format(value, index, text) {

	var p = text.charAt(index - 1);
	var n = text.charAt(index + value.length);

	if ((!p || REG_EMPTYCHAR.test(p)) && (!n || REG_EMPTYCHAR.test(n))) {

		var c = value.charAt(0);
		var count = value.charAt(1) === c ? 2 : 1;
		var inner = value.substring(count, value.length - count);
		var beg = '';
		var end = '';
		var tag;

		// Own formatting or formatting inside, not e.g. "snake_case"
		if (c === '*' || REG_NESTED['*'].test(inner)) {
			tag = value.indexOf('**') === -1 ? 'em' : 'strong';
			beg += '<' + tag + '>';
			end = '</' + tag + '>' + end;
		}

		if (c === '_' || REG_NESTED['_'].test(inner)) {
			tag = value.indexOf('__') === -1 ? 'u' : 'b';
			beg += '<' + tag + '>';
			end = '</' + tag + '>' + end;
		}

		if (c === '~' || REG_NESTED['~'].test(inner)) {
			beg += '<strike>';
			end = '</strike>' + end;
		}

		return beg + inner + end;
	}

	return value;
}

function markdown_id(prefix, value) {
	// "<value>" outside of the code is used without brackets
	value = value.replace(REG_IDTAGS, (text, tag) => tag == null ? text : tag).replace(REG_TAGS, '');
	return prefix + value.slug().replace(REG_DASH, '-');
}

function markdown_icon(value) {

	var beg = -1;
	var end = -1;

	for (var i = 0; i < value.length; i++) {
		var code = value.charCodeAt(i);
		if (code === 58) {
			if (beg === -1)
				beg = i + 1;
			else
				end = i;
		}
	}

	var icon = value.substring(beg, end);
	if (icon.indexOf(' ') === -1)
		icon = 'ti ti-' + icon;
	return value.substring(0, beg - 1) + '<i class="' + icon + '"></i>' + value.substring(end + 1);
}

function markdown_urlify(str) {
	return str.replace(REG_URLIFY, function(text, space, url) {

		// inline code
		if (!url)
			return text;

		var end = url.length;

		while (end) {
			var c = url.charAt(end - 1);
			if (c === '.' || c === ',' || (c === ')' && url.indexOf('(') === -1))
				end--;
			else
				break;
		}

		var tmp = url.substring(0, end);
		return space + '[' + tmp + '](' + tmp + ')' + url.substring(end);
	});
}

function parseul(builder) {

	var ul = {};
	var is = false;
	var currentindex = -1;
	var output = [];

	for (var i = 0; i < builder.length; i++) {

		var line = builder[i];

		if (line.charAt(0) === '\0') {

			if (!is)
				currentindex = output.push('<ul />') - 1;

			var key = currentindex + '';
			is = true;

			var tmp = line.substring(1);
			var index = tmp.indexOf('<');
			var obj = {};
			obj.index = i;
			obj.type = tmp.substring(0, 2);
			obj.offset = +tmp.substring(2, index).trim();
			obj.line = line.substring(index + 1);

			if (ul[key])
				ul[key].push(obj);
			else
				ul[key] = [obj];

		} else {
			output.push(line);
			is = false;
		}
	}

	for (var key in ul) {

		var line = +key;
		var arr = ul[key];
		var lines = [];
		var tags = [];
		var offsets = [];

		for (var i = 0; i < arr.length; i++) {

			var li = arr[i];
			var beg = li.type === 'ul' ? '<ul>' : li.type === 'o1' ? '<ol type="1">' : '<ol type="a">';
			var end = li.type === 'ul' ? '</ul>' : '</ol>';

			if (!i) {
				lines.push(beg);
				tags.push(end);
				offsets.push(li.offset);
			} else if (li.offset > offsets[offsets.length - 1]) {
				// A nested list belongs to the previous item
				lines[lines.length - 1] = lines[lines.length - 1].replace(/<\/li>$/, '');
				tags.push(end + '</li>');
				offsets.push(li.offset);
				lines.push(beg);
			} else {
				while (offsets.length > 1 && li.offset <= offsets[offsets.length - 2]) {
					offsets.pop();
					lines.push(tags.pop());
				}
				offsets[offsets.length - 1] = Math.min(li.offset, offsets[offsets.length - 1]);
			}

			lines.push(li.line);
		}

		while (tags.length)
			lines.push(tags.pop());

		output[line] = lines.join('\n');
	}

	return output;
}

function codescope(line, tokens, formatting) {
	return line.indexOf('`') === -1 ? line : line.replace(REG_CODE, text => tokens_add(tokens, formatting === false ? text : markdown_code(text), text));
}

function formatline(line) {
	var tokens = [];
	return tokens_html(tokens, codescope(line, tokens).replace(REG_FORMAT, markdown_format));
}

// Returns indexes of closing parentheses
function parentheses(val) {

	var output = {};
	var stack = [];

	for (var i = 0; i < val.length; i++) {
		var c = val.charCodeAt(i);
		if (c === 40)
			stack.push(i);
		else if (c === 41 && stack.length)
			output[stack.pop()] = i;
	}

	return output;
}

// Finds all [text](link) and ![text](link), the method "fn(text, link, image, raw)" returns a replacement or null
function linkscope(val, onlyimages, fn) {

	if (val.indexOf('](') === -1 && val.indexOf('] (') === -1)
		return val;

	var pairs = parentheses(val);
	var last = val.lastIndexOf(')');
	var output = '';
	var pos = 0;
	var beg = -1;

	for (var i = 0; i < last; i++) {

		var c = val.charCodeAt(i);

		if (c === 91) {
			beg = i;
			continue;
		}

		if (c !== 93 || beg === -1)
			continue;

		// maybe a link mistake: [text] (link)
		var index = i + (val.charAt(i + 1) === ' ' ? 2 : 1);
		if (val.charAt(index) !== '(')
			continue;

		var end = pairs[index] || val.indexOf(')', index);
		if (end === -1)
			break;

		var image = beg > pos && val.charAt(beg - 1) === '!';

		if (image || !onlyimages) {
			var start = beg - (image ? 1 : 0);
			output += val.substring(pos, start) + fn(val.substring(beg + 1, i), val.substring(index + 1, end), image, val.substring(start, end + 1), val.substring(i, end + 1));
			pos = end + 1;
			i = end;
		} else {
			// Images can't be in the address
			i = end;
		}

		beg = -1;
	}

	return pos ? (output + val.substring(pos)) : val;
}

// Processes inline elements, generated HTML is stored in tokens
function inline(line, opt, tokens) {

	line = codescope(line, tokens, opt.formatting);

	if (opt.images !== false)
		line = linkscope(line, true, (text, link, image, raw) => tokens_add(tokens, markdown_image(tokens_raw(tokens, text), tokens_raw(tokens, link)), raw));

	if (opt.links !== false) {

		line = linkscope(line, false, function(text, link, image, raw, rawend) {
			var tag = markdown_link(tokens_raw(tokens, link), text);
			// The address can't be formatted
			if (text === link)
				text = tokens_add(tokens, tokens_html(tokens, text), text);
			return tokens_add(tokens, tag[0], image ? '![' : '[') + text + tokens_add(tokens, tag[1], rawend);
		});

		if (line.indexOf('&lt;') !== -1) {
			line = line.replace(REG_AUTOLINK, function(text, value) {
				var html = markdown_autolink(tokens_raw(tokens, value));
				return html ? tokens_add(tokens, html, text) : text;
			});
		}
	}

	if (opt.keywords !== false)
		line = line.replace(REG_KEYWORDS, (text, keyword, type) => tokens_add(tokens, '<span class="markdown-keyword" data-type="' + markdown_attr(tokens_raw(tokens, type)) + '">', '{') + keyword + tokens_add(tokens, '</span>', '}(' + type + ')'));

	if (opt.formatting !== false)
		line = line.replace(REG_FORMAT, markdown_format);

	if (opt.icons !== false)
		line = line.replace(REG_ICONS, markdown_icon);

	return line;
}

String.prototype.markdown = function(opt, nested) {

	// opt.wrap = true;
	// opt.linetag = 'p';
	// opt.ul = true;
	// opt.code = true;
	// opt.images = true;
	// opt.links = true;
	// opt.formatting = true;
	// opt.icons = true;
	// opt.tables = true;
	// opt.br = true;
	// opt.headlines = true;
	// opt.hr = true;
	// opt.blockquotes = true;
	// opt.sections = true;
	// opt.custom
	// opt.footnotes = true;
	// opt.urlify = true;
	// opt.keywords = true;
	// opt.emptynewline = true;
	// opt.bookmarks = true;
	// opt.prefix = '';

	var str = this.replace(REG_NIL, '');

	if (!opt)
		opt = {};

	if (opt.bookmarks == null)
		opt.bookmarks = true;

	var lines = str.split(/\r?\n/);
	var builder = [];
	var table = null;
	var tokens;
	var iscode = false;
	var isblock = false;
	var ishead = 0;
	var isprevblock = false;
	var headline = '<{0}' + (opt.bookmarks ? ' id="{3}"' : '') + ' class="markdown-line" data-index="{1}">{2}</{0}>';
	var line;
	var tmp;
	var prefix = opt.prefix || '';

	if (opt.wrap == null)
		opt.wrap = true;

	if (opt.linetag == null)
		opt.linetag = 'p';

	var closetable = function() {
		if (table) {
			table = null;
			if (opt.tables !== false)
				builder.push('</tbody></table>');
		}
	};

	var closecode = function() {
		iscode = false;
		if (opt.code !== false) {
			// Empty code
			tmp && builder.push(tmp);
			builder[builder.length - 1] += '</code></pre></div>';
		}
		tmp = '';
	};

	for (var i = 0; i < lines.length; i++) {

		lines[i] = lines[i].replace(REG_ENCODETAGS, ENCODE);

		var three = lines[i].substring(0, 3);

		if (iscode) {
			if (three === '```')
				closecode();
			else if (opt.code !== false) {
				builder.push(tmp + lines[i]);
				tmp = '';
			}
			continue;
		}

		if (!lines[i]) {

			if (opt.emptynewline !== false && !lines[i - 1])
				builder.push('<br />');

			closetable();
			builder.push('');
			continue;
		}

		if (three === ':::' || three === '===') {

			closetable();

			if (isblock) {
				if (opt.blocks !== false)
					builder[builder.length - 1] += '</div></div>';
				isblock = false;
				isprevblock = true;
				continue;
			}

			isblock = true;
			if (opt.blocks !== false) {
				line = lines[i].substring(3).trim();
				if (opt.formatting !== false)
					line = formatline(line);
				if (opt.custom)
					line = opt.custom(line);
				if (opt.html)
					line = opt.html(line, 'block');
				builder.push('<div class="markdown-block markdown-line" data-line="{0}"><span class="markdown-showblock"><i class="ti ti-plus"></i>{1}</span><div class="hidden">'.format(i, line));
			}
			continue;
		}

		if (!isblock && lines[i] && isprevblock) {
			builder.push('<br />');
			isprevblock = false;
		}

		if (three === '```') {
			closetable();
			iscode = true;
			tmp = '<div class="markdown-code markdown-line hidden"><pre class="noscrollbar"><code class="lang-{0}">'.format(markdown_attr(lines[i].substring(3).trim()));
			continue;
		}

		line = lines[i];

		if (opt.br !== false)
			line = line.replace(REG_BR, '<br />');

		if (line.length > 10 && opt.urlify !== false && opt.links !== false)
			line = markdown_urlify(line);

		if (opt.custom)
			line = opt.custom(line);

		tokens = [];

		if (line.length > 2 && line !== '***' && line !== '---')
			line = inline(line, opt, tokens);

		if (line[0] === '|') {

			if (!table) {

				var next = lines[i + 1] || '';

				if (next[0] === '|') {

					table = [];
					ishead = 2;

					if (markdown_istableline(next)) {
						for (let column of markdown_columns(next)) {
							column = column.trim();
							table.push(column.charAt(column.length - 1) === ':' ? (column[0] === ':' ? 'center' : 'right') : 'left');
						}
						ishead = 1;
						i++;
					}

					if (opt.tables !== false)
						builder.push('<table class="table table-bordered"><thead>');

				} else if (opt.tables === false)
					continue;
			}

			// One line isn't a table, it's processed as a text
			if (table) {

				if (opt.tables !== false && (ishead || line.indexOf('--') === -1 || !markdown_istableline(line))) {
					if (ishead === 1)
						builder.push(markdown_table(line, table, true, tokens) + '</thead><tbody>');
					else if (ishead === 2)
						builder.push('<tbody>' + markdown_table(line, table, false, tokens));
					else
						builder.push(markdown_table(line, table, false, tokens));
				}

				ishead = 0;
				continue;
			}
		}

		closetable();
		line = tokens_html(tokens, line, opt.ul !== false && REG_ORDERED.test(line.trim()));

		if (line.charAt(0) === '#') {

			if (line.substring(0, 2) === '# ') {
				tmp = line.substring(2).trim();
				if (opt.headlines !== false) {
					if (opt.html)
						tmp = opt.html(tmp, '#');
					builder.push(headline.format('h1', i, tmp, opt.bookmarks ? markdown_id(prefix, tmp) : ''));
				}
				continue;
			}

			if (line.substring(0, 3) === '## ') {
				tmp = line.substring(3).trim();
				if (opt.headlines !== false) {
					if (opt.html)
						tmp = opt.html(tmp, '##');
					builder.push(headline.format('h2', i, tmp, opt.bookmarks ? markdown_id(prefix, tmp) : ''));
				}
				continue;
			}

			if (line.substring(0, 4) === '### ') {
				tmp = line.substring(4).trim();
				if (opt.headlines !== false) {
					if (opt.html)
						tmp = opt.html(tmp, '###');
					builder.push(headline.format('h3', i, tmp, opt.bookmarks ? markdown_id(prefix, tmp) : ''));
				}
				continue;
			}

			if (line.substring(0, 5) === '#### ') {
				tmp = line.substring(5).trim();
				if (opt.headlines !== false) {
					if (opt.html)
						tmp = opt.html(tmp, '####');
					builder.push(headline.format('h4', i, tmp, opt.bookmarks ? markdown_id(prefix, tmp) : ''));
				}
				continue;
			}

			if (line.substring(0, 6) === '##### ') {
				tmp = line.substring(6).trim();
				if (opt.headlines !== false) {
					if (opt.html)
						tmp = opt.html(tmp, '#####');
					builder.push(headline.format('h5', i, tmp, opt.bookmarks ? markdown_id(prefix, tmp) : ''));
				}
				continue;
			}
		}

		tmp = line.substring(0, 3);

		if (tmp === '---' || tmp === '***') {
			if (opt.hr !== false)
				builder.push('<hr class="markdown-line' + (tmp.charAt(0) === '-' ? '1' : '2') + ' markdown-line" data-line="' + i + '" />');
			continue;
		}

		// footnotes
		if ((/^#\d+:(\s)+/).test(line)) {
			if (opt.footnotes !== false) {
				tmp = line.indexOf(':');
				builder.push('<div class="markdown-footnotebody" data-id="{0}"><span>{0}:</span> {1}</div>'.format(markdown_attr(line.substring(1, tmp).trim()),line.substring(tmp + 1).trim()));
			}
			continue;
		}

		if (line.substring(0, 5) === '&gt; ') {
			if (opt.blockquotes !== false) {
				line = line.substring(5).trim();
				if (opt.html)
					line = opt.html(line, 'blockquote');
				builder.push('<blockquote class="markdown-line" data-line="' + i + '">' + line + '</blockquote>');
			}
			continue;
		}

		if (line.substring(0, 5) === '&lt; ') {
			if (opt.sections !== false) {
				line = line.substring(5).trim();
				if (opt.html)
					line = opt.html(line, 'section');
				builder.push('<section class="markdown-line" data-line="' + i + '">' + line + '</section>');
			}
			continue;
		}

		var tmpline = line.trim();

		if (opt.ul !== false && REG_ORDERED.test(tmpline)) {

			var size = line.match(REG_ORDEREDSIZE);
			if (size)
				size = size[0].replace(/\t/g, '    ').length;
			else
				size = 0;

			var c = tmpline.charAt(0);
			var ultype = c === '-' || c === '*' || c === '+' ? 'ul' : 'ol';
			var tmpstr = (ultype === 'ol' ? tmpline.substring(tmpline.indexOf('.') + 1) : tmpline.substring(2));
			var istask = false;

			var tt = tmpstr.trim().substring(0, 3);
			istask = tt === '[ ]' || tt === '[x]';

			var tmpval = tmpstr.trim();

			if (opt.html)
				tmpval = opt.html(tmpval, 'li');

			builder.push('\0' + (ultype === 'ol' ? ('o' + ((/\d+\./).test(tmpline) ? '1' : 'a')) : 'ul') + size + '<li data-line="{0}" class="markdown-line{1}">'.format(i, istask ? ' markdown-task' : '') + tmpval.replace(/\[x\]/g, '<i class="ti ti-check-square green"></i>').replace(/\[\s\]/g, '<i class="ti ti-square"></i>') + '</li>');

		} else {
			if (line) {
				line = line.trim();
				if (opt.html)
					line = opt.html(line, opt.linetag);
			}
			line && builder.push((opt.linetag ? ('<' + opt.linetag + ' class="markdown-line" data-line="' + i +  '">') : '') + line.trim() + (opt.linetag ? ('</' + opt.linetag + '>') : ''));
		}
	}

	closetable();
	iscode && closecode();

	if (isblock && opt.blocks !== false)
		builder[builder.length - 1] += '</div></div>';

	builder = parseul(builder);
	return (opt.wrap ? ('<div class="markdown' + (nested ? '' : ' markdown-container') + '">') : '') + builder.join('\n').replace(/\t/g, '    ') + (opt.wrap ? '</div>' : '');
};