/* eslint-disable */
require('../../index');
require('../../test');

// Checks the CSS minificator: strings, nested rules, variables, compression of values and "<style>" in HTML

CONF.$imprint = false;
CONF.$minifycss = true;

function equal(name, value, expected) {
	Test.print(name, value === expected ? null : 'Expected ' + JSON.stringify(expected) + ', but got ' + JSON.stringify(value));
}

function css(name, input, expected) {
	equal(name, U.minify_css(input), expected);
}

// Parts which can't be changed
css('Strings', 'a { content: ": "; b: "x  , y"; c: "{ ; }"; d: \'/* x */\'; e: "\\"  \\\\"; }', 'a{content:": ";b:"x  , y";c:"{ ; }";d:\'/* x */\';e:"\\"  \\\\"}');
css('Strings: selector', '[style*="display: none"] , a[href$=".png"] { top: 0; }', '[style*="display: none"],a[href$=".png"]{top:0}');
css('URL', 'a { b: url( http://x.com/*.png ); c: url(data:image/png;base64,AA==); d: url( "x  y.png" ); }', 'a{b:url(http://x.com/*.png);c:url(data:image/png;base64,AA==);d:url("x  y.png")}');
css('Escaped chars', '.w-1\\/2 , .a\\:b , .\\31 0 { top: 0; }\n.x { width: 1px\\9 ; }', '.w-1\\/2,.a\\:b,.\\31 0{top:0}.x{width:1px\\9 }');
css('Comments', '/*! x */ a { /* } */ color: red /* x */; }\n/* x */ b { margin: 1px/**/2px; }', 'a{color:red}b{margin:1px 2px}');
css('View engine', '@{if a}\n.a { color: @{b("}")}; @{if c} top: 0; @{fi} }\n@{fi}\n.a { .b { top: 0; } }', '@{if a}.a{color:@{b("}")};@{if c}top:0;@{fi}}@{fi}.a .b{top:0}');

// White spaces
css('Selector', '.a\n.b , a  :hover > b + c ~ d:is( b , c ) { top: 0; }', '.a .b,a :hover>b+c~d:is(b,c){top:0}');
css('Windows new lines', 'a {\r\n\tfont:\r\n\t\t12px\r\n\t\tserif;\r\n}', 'a{font:12px serif}');
css('Functions', 'a { width: calc( 100% - (10px + 2px) ); transition: a .3s , b .3s; }', 'a{width:calc(100% - (10px + 2px));transition:a .3s,b .3s}');
css('Custom properties', ':root { --a: ; --b: { x: y; }; --c:  1px  2px; --d: #ffffff; }', ':root{--a: ;--b:{ x: y; };--c:1px 2px;--d:#ffffff}');
css('Not closed block', '.a { color: red', '.a{color:red');
css('Needless closing bracket', '.a { top: 0 } }\n.b { top: 0 }', '.a{top:0}}.b{top:0}');

// Values
css('Colors', '#aaaaaa { color: #FFFFFF; b: #aabbcc #aabbcd #11223344 #ffffff80; }', '#aaaaaa{color:#FFF;b:#abc #aabbcd #1234 #ffffff80}');
css('Margin', 'a { margin: 0 0 0 0; margin: 0px 5px 0px 5px !important; margin: 20px 0 0 0; margin: 1px 2px 3px 2px; margin: calc(1px + 2px) 0; }', 'a{margin:0;margin:0 5px!important;margin:20px 0 0;margin:1px 2px 3px;margin:calc(1px + 2px) 0}');
css('Margin: unknown values', 'a { margin: var(--a) 0 var(--a) 0; padding: @{a} 0 @{a} 0; margin-top: 0px; }', 'a{margin:var(--a) 0 var(--a) 0;padding:@{a} 0 @{a} 0;margin-top:0px}');

// Nested rules
css('Nested: declarations', '.a { color: red; .b { top: 0; } left: 0; }', '.a{color:red}.a .b{top:0}.a{left:0}');
css('Nested: levels', '.a { .b { > .c { top: 0; } } }', '.a .b>.c{top:0}');
css('Nested: more selectors', '.a, .b { .c, .d { top: 0; } }', '.a .c,.b .c,.a .d,.b .d{top:0}');
css('Nested: &', '.a { &:hover { top: 0; } .x & { top: 1px; } & + & { top: 2px; } &-b { top: 3px; } }', '.a:hover{top:0}.x .a{top:1px}.a+.a{top:2px}.a-b{top:3px}');
css('Nested: & after a tag', 'li { .x& { top: 0; } }\n.a .b { .x& { top: 0; } }', '.x:is(li){top:0}.x:is(.a .b){top:0}');
css('Nested: @media', '.a { top: 0; @media (max-width: 9px) { top: 1px; .b { top: 2px; } } }', '.a{top:0}@media (max-width:9px){.a{top:1px}.a .b{top:2px}}');
css('Nested: in @media', '@media print { @supports (top: 0) { .a { .b { top: 0; } } } }', '@media print{@supports (top:0){.a .b{top:0}}}');
css('Nested: @keyframes', '.a { @keyframes x { from { top: 0; } to { top: 1px; } } animation: x 1s; }', '@keyframes x{from{top:0}to{top:1px}}.a{animation:x 1s}');
css('Statements', '@charset "utf-8";\n@import url("a.css") print;\n@layer a, b;\n@font-face { src: url(a.woff); }', '@charset "utf-8";@import url("a.css") print;@layer a,b;@font-face{src:url(a.woff)}');

// Variables
css('Variables', '$a: red; $b : $a;$font: "A  B", serif;\na { color: $b; border: 1px solid $a; font-family: $font }\n@media (max-width: $c || 9px) { b { width: calc($d||1px + 2px); } }', 'a{color:red;border:1px solid red;font-family:"A  B",serif}@media (max-width:9px){b{width:calc(1px + 2px)}}');
css('Variables: default value', 'a { font: $x || Arial, serif; color: rgba($y||0, 0, 0, 1); top: $z || 0 !important; left: $unknown; }', 'a{font:Arial,serif;color:rgba(0,0,0,1);top:0!important;left:$unknown}');
css('Variables: cycle', '$a: $b; $b: $a;\na { top: $a; }', 'a{top:$a}');

// HTML
equal('HTML: empty style', F.TMinificators.htmlcss('<style></style><p>A:  b, c</p><style media="print">a { top: 0; }</style><p>A:  b</p>'), '<style></style><p>A:  b, c</p><style media="print">a{top:0}</style><p>A:  b</p>');

// Speed
var value = '.a { background: ' + 'url(x), '.repeat(20000) + 'none; }';
var time = Date.now();
U.minify_css(value);
Test.print('A lot of commas', Date.now() - time < 1000 ? null : 'It takes ' + (Date.now() - time) + ' ms');

process.exit(0);
