const G = require('./grammar.js');
const T = [
  [['HELLO'], 'Hello.'],
  [['MY', 'NAME', 'A', 'N', 'I', 'T', 'A'], 'My name is Anita.'],
  [['HELLO', 'MY', 'NAME', 'R', 'A', 'V', 'I'], 'Hello, my name is Ravi.'],
  [['YOU', 'NAME', 'WHAT'], 'What is your name?'],
  [['NAME', 'YOU', 'WHAT'], 'What is your name?'],
  [['HELLO', '|', 'YOU', 'NAME', 'WHAT'], 'Hello. What is your name?'],
  [['HOW', 'YOU'], 'How are you?'],
  [['HELLO', 'HOW', 'YOU'], 'Hello, how are you?'],
  [['YOU', 'WANT', 'HELP'], 'Do you want help?'],
  [['WANT', 'HELP'], 'I want help.'],
  [['YOU', 'WANT', 'WHAT'], 'What do you want?'],
  [['HELP'], 'Help!'],
  [['HELP', 'PLEASE'], 'Please help me.'],
  [['PLEASE', 'HELP'], 'Please help me.'],
  [['STOP', 'PLEASE'], 'Please stop.'],
  [['STOP'], 'Stop!'],
  [['THANK YOU'], 'Thank you.'],
  [['YES', 'THANK YOU'], 'Yes. Thank you.'],
  [['YES', 'PLEASE'], 'Yes, please.'],
  [['NO', 'THANK YOU'], 'No. Thank you.'],
  [['SORRY'], 'I am sorry.'],
  [['YES'], 'Yes.'],
  [['NO'], 'No.'],
  [['LOVE', 'YOU'], 'I love you.'],
  [['YOU', 'BEAUTIFUL'], 'You are beautiful.'],
  [['YOU', 'FINISH'], 'Are you finished?'],
  [['FINISH'], 'I am finished.'],
  [['WHERE'], 'Where?'],
  [['YOU', 'WHERE'], 'Where are you?'],
  [['GOOD'], 'Good.'],
  [['MY', 'NAME', 'S', 'A', 'R', 'A', '|', 'THANK YOU'], 'My name is Sara. Thank you.'],
  [['PLEASE', 'YOU', 'HELP'], 'Can you help me, please?'],
  [['WANT', 'W', 'A', 'T', 'E', 'R'], 'I want water.'],
  [['SORRY', '|', 'WHAT'], 'I am sorry. What?'],
  [['FINISH', 'THANK YOU'], 'I am finished. Thank you.'],
  [['GOOD', 'THANK YOU'], 'Good. Thank you.'],
  [['WHERE', 'T', 'O', 'I', 'L', 'E', 'T'], 'Where is the toilet?'],
  [['HELLO', '|', 'LOVE', 'YOU'], 'Hello. I love you.'],
  [['SORRY', '|', 'MY', 'NAME', 'R', 'A', 'V', 'I'], 'I am sorry. My name is Ravi.'],
];
let bad = 0;
for (const [tok, exp] of T) {
  const r = G.translate(tok);
  if (r.text !== exp) { console.log('FAIL', JSON.stringify(tok), '->', JSON.stringify(r.text), '| expected', JSON.stringify(exp)); bad++; }
}
// uncertain cases must say so
const u = G.translate(['YOU', 'WANT', 'HELP']);
if (u.confidence !== 'medium' || !u.alternatives.length) { console.log('FAIL medium confidence for question/statement'); bad++; }
const f = G.translate(['WANT', 'FINISH', 'LOVE']);
if (f.confidence !== 'low') { console.log('FAIL low confidence on unknown combination', f); bad++; }
// language-model guard
const toks = ['MY', 'NAME', 'A', 'N', 'I', 'T', 'A'];
const chk = [['My name is Anita.', true], ['My name is Anna and I am 12.', false], ['Hello there, nice to meet you all today my friend how are you', false], ['My name is Bob.', false], ['', false]];
for (const [a, e] of chk) if (G.acceptLLM(a, toks) !== e) { console.log('FAIL acceptLLM', a); bad++; }
console.log(bad ? 'FAILED ' + bad : 'ALL SENTENCE-MAKER TESTS PASS (' + (T.length + 7) + ')');
if (f.confidence === 'low') console.log('fallback example:', f.text, '| notes:', f.notes.join('; '));
