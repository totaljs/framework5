/* eslint-disable */
require('../../index');
require('../../test');

// Parsing of real-world HTML, selectors and modifying of elements
const parseHTML = require('../../htmlparser').parseHTML;

function tree(node) {
	return node.children.map(n => n.tagName === 'TEXT' ? n.textContent : (n.tagName + (Object.keys(n.attrs).length ? JSON.stringify(n.attrs) : '') + '(' + tree(n) + ')')).join('|');
}

function equal(name, value, expected) {
	Test.print(name, value === expected ? null : ('Expected: ' + expected + ', found: ' + value));
}

function first(html, selector) {
	return parseHTML(html).find(selector)[0];
}

Test.push('HTML content', function(next) {

	equal('void: BR', tree(parseHTML('<p>a<br>b</p><p>c</p>')), 'P(a|BR()|b)|P(c)');
	equal('void: IMG with slash', tree(parseHTML('<img src="a.png" /><b>1</b>')), 'IMG{"src":"a.png"}()|B(1)');
	equal('void: META, LINK', tree(parseHTML('<head><meta charset="utf-8"><link rel="x"><title>T</title></head><body>B</body>')), 'HEAD(META{"charset":"utf-8"}()|LINK{"rel":"x"}()|TITLE(T))|BODY(B)');
	equal('void: XML ignores HTML rules', tree(parseHTML('<br>1</br><c/>', false, null, true)), 'BR(1)|C()');

	equal('attributes: single quotes', tree(parseHTML("<a href='x' class='y'>1</a>")), 'A{"href":"x","class":"y"}(1)');
	equal('attributes: without quotes', tree(parseHTML('<a href=x disabled>1</a>')), 'A{"href":"x","disabled":""}(1)');
	equal('attributes: > in the value', tree(parseHTML('<a title="a > b">1</a>')), 'A{"title":"a > b"}(1)');
	equal('attributes: mixed quotes', first('<a data-x=\'{"a":1}\'>1</a>', 'a').attrd('x'), '{"a":1}');
	equal('attributes: new line', tree(parseHTML('<div><div\n\tclass="a">1</div>2</div><b>3</b>')), 'DIV(DIV{"class":"a"}(1)|2)|B(3)');

	equal('tags: letter case', tree(parseHTML('<DIV>1</div ><p>2</p>')), 'DIV(1)|P(2)');
	equal('tags: stray end tag', tree(parseHTML('<p>1</p></div><p>2</p>')), 'P(1)|P(2)');
	equal('tags: unclosed', tree(parseHTML('<p>unclosed')), 'P(unclosed)');
	equal('tags: LI without end', tree(parseHTML('<ul><li>1<li>2</ul><p>3</p>')), 'UL(LI(1)|LI(2))|P(3)');
	equal('tags: nested lists', tree(parseHTML('<ul><li>1<ul><li>2</li></ul></li><li>3</li></ul>')), 'UL(LI(1|UL(LI(2)))|LI(3))');
	equal('text: less-than', tree(parseHTML('<p>a < b</p>c < d')), 'P(a < b)|c < d');

	equal('script: raw content', tree(parseHTML('<script>if (a<b) x("<b><!-- c -->");</script><p>2</p>')), 'SCRIPT(if (a<b) x("<b><!-- c -->");)|P(2)');
	equal('comments: removed', tree(parseHTML('<p>1<!-- <b> --></p><!-- c --><b>2</b>')), 'P(1)|B(2)');
	equal('CDATA', parseHTML('<a>t<![CDATA[<x>]]>u</a>', false, null, true).toString(), '<a>t<![CDATA[<x>]]>u</a>');

	let errors = [];
	parseHTML('<p>1</p></b>', false, tag => errors.push(tag));
	equal('onerror: stray end tag', errors.join(), '/b');

	next();
});

Test.push('Selectors', function(next) {

	let dom = parseHTML('<div id="1" class="a b"><p id="2" class="a" title="x, y"><b id="3">1</b></p></div><div id="4" class="a"><b id="5">1</b></div>');
	let find = (selector, expected) => equal(selector, dom.find(selector).map(n => n.attrs.id).join(), expected);

	find('.a.b', '1');
	find('p#2.a', '2');
	find('p[id="2"][title="x, y"]', '2');
	find('div  b', '3,5');
	find('div > b', '5');
	find('div > p > b', '3');
	find('> div', '1,4');
	find('b, b', '3,5');
	find('p, b', '2,3,5');
	find('i', '');

	dom = parseHTML('<div id="1"><section><div id="2"><p>1</p></div></section></div>');
	equal('closest()', dom.find('p')[0].closest('div').map(n => n.attrs.id).join(), '2,1');
	equal('closest(): not found', dom.find('p')[0].closest('table').length, 0);

	next();
});

Test.push('Modifying', function(next) {

	let dom = parseHTML('<div><i>0</i></div>');
	let div = dom.find('div')[0];
	let item = div.append('<p>1</p>');

	equal('append(): parent', item.parent() === div, true);
	item.remove();
	equal('append(): remove()', dom.html(), '<div><i>0</i></div>');

	div.prepend('<b>1</b>');
	dom.find('b')[0].remove();
	equal('prepend(): remove()', dom.html(), '<div><i>0</i></div>');

	equal('css(): URL', first('<p style="background:url(data:image/png;base64,AA==);color: red">1</p>', 'p').css('margin', '0').attr('style'), 'background:url(data:image/png;base64,AA==);color:red;margin:0');
	equal('css(): spaces', first('<p style="color: red; margin: 0">1</p>', 'p').css('margin', '1px').attr('style'), 'color:red;margin:1px');
	equal('attr(): class after aclass()', first('<p class="a">1</p>', 'p').aclass('b').attr('class', 'z').aclass('c').attr('class'), 'z c');
	equal('attr(): zero', first('<p>1</p>', 'p').attr('data-x', 0).outerHTML, '<p data-x="0">1</p>');
	equal('attr(): quotes', first('<p>1</p>', 'p').attr('title', 'a"b').outerHTML, '<p title="a&quot;b">1</p>');

	next();
});

Test.push('Large documents', function(next) {

	let time = function(name, html, check, isxml) {
		let beg = Date.now();
		let dom = parseHTML(html, false, null, isxml);
		let duration = Date.now() - beg;
		Test.print(name, duration > 2000 ? ('Too slow: ' + duration + ' ms') : check(dom) ? null : 'Invalid content');
	};

	time('nested elements', '<a>'.repeat(20000) + 'x' + '</a>'.repeat(20000), dom => dom.children.length === 1, true);
	time('unclosed elements', '<b>'.repeat(5000), dom => dom.children.length === 1);
	time('stray end tags', '<b>'.repeat(20000) + '</i>'.repeat(20000), dom => dom.children.length === 1);
	time('siblings', '<p>x</p>'.repeat(30000), dom => dom.children.length === 30000);
	time('comments', Array.from({ length: 20000 }, (_, i) => '<!-- ' + i + ' --><p>x</p>').join(''), dom => dom.children.length === 20000);
	time('unclosed comments', '<!-- '.repeat(50000), () => true);
	time('unclosed attributes', '<a b="'.repeat(50000), () => true);

	next();
});

setTimeout(() => Test.run(() => process.exit(0)), 100);
