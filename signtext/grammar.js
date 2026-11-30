/* SignBridge: recognised signs -> English sentence ("sentence maker", rule based, works offline).
 * Browser: window.SignGrammar    Node: require('./grammar.js')
 *
 * Input : array of recognised tokens in signing order, e.g. ['MY','NAME','A','N','I','T','A'].
 *         Single letters in a row are joined into a fingerspelled word. The token '|' marks a pause (new sentence).
 * Output: { text, confidence:'high'|'medium'|'low', alternatives:[...], notes:[...] }
 *
 * Why rules first: ASL has no "is/are/am", no articles, and puts question words last. The vocabulary is small
 * (19 words), so every combination can be written down and tested. A language model is an OPTIONAL polish on top
 * (see llmPrompt / acceptLLM at the bottom); the rules always work with no internet.
 */
(function (root) {
  'use strict';
  var WORDS = ['HELLO', 'MY', 'YES', 'NO', 'HELP', 'PLEASE', 'THANK YOU', 'WHAT', 'HOW', 'GOOD', 'BEAUTIFUL', 'STOP', 'SORRY', 'NAME', 'WHERE', 'YOU', 'LOVE', 'WANT', 'FINISH'];
  var WH = { WHAT: 'What', WHERE: 'Where', HOW: 'How' };
  var ADJ = { GOOD: 'good', BEAUTIFUL: 'beautiful', SORRY: 'sorry', FINISH: 'finished' };
  var VERB = { WANT: 'want', LOVE: 'love', HELP: 'help' };

  function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function titleName(s) { return s.charAt(0) + s.slice(1).toLowerCase(); }

  /* 1. tokens -> units: {t:'S', w:'GOOD'} signs, {t:'X', w:'ANITA'} fingerspelled words, {t:'|'} pauses */
  function units(tokens) {
    var out = [], buf = '';
    function flush() { if (buf) { out.push({ t: 'X', w: buf }); buf = ''; } }
    tokens.forEach(function (raw) {
      var k = String(raw).toUpperCase().trim();
      if (k === '|') { flush(); out.push({ t: '|' }); }
      else if (/^[A-Z]$/.test(k)) buf += k;
      else { flush(); if (k) out.push({ t: 'S', w: k }); }
    });
    flush();
    return out;
  }
  function split(us) {
    var cl = [[]];
    us.forEach(function (u) { if (u.t === '|') cl.push([]); else cl[cl.length - 1].push(u); });
    return cl.filter(function (c) { return c.length; });
  }
  var isS = function (u, w) { return u && u.t === 'S' && (w == null || u.w === w); };

  /* 2. one clause -> sentence. Returns {s, c, alt, n} */
  function clause(us) {
    var notes = [], alt = [], pre = [], post = [], core = us.slice();

    // greetings / answers at the start
    if (isS(core[0], 'HELLO')) { pre.push('Hello'); core.shift(); }
    if (isS(core[0], 'YES')) { pre.push('Yes'); core.shift(); }
    else if (isS(core[0], 'NO')) { pre.push('No'); core.shift(); }
    // politeness words at either end
    var please = false, thanks = false;
    if (isS(core[0], 'PLEASE')) { please = true; core.shift(); }
    if (isS(core[core.length - 1], 'PLEASE')) { please = true; core.pop(); }
    if (isS(core[0], 'THANK YOU')) { thanks = true; core.shift(); }
    else if (isS(core[core.length - 1], 'THANK YOU')) { thanks = true; core.pop(); }
    if (!core.length && !pre.length && !please && !thanks) return null;

    var body = null, conf = 'high';
    var W = core.map(function (u) { return u.t === 'X' ? '#' : u.w; });      // '#' = a fingerspelled word
    var key = W.join(' ');
    var spell = (core.filter(function (u) { return u.t === 'X'; })[0] || {}).w, isName = false;

    if (!core.length) body = null;
    // ---- names
    else if (/^MY NAME #$/.test(key) || /^NAME #$/.test(key)) { body = 'My name is ' + titleName(spell) + '.'; isName = true; }
    else if (/^(YOU NAME|NAME YOU|YOU NAME WHAT|NAME YOU WHAT|NAME WHAT|YOUR NAME)$/.test(key)) body = 'What is your name?';
    else if (key === 'YOU NAME #') { body = 'Your name is ' + titleName(spell) + '.'; isName = true; }
    else if (key === 'WANT #') { body = 'I want ' + spell.toLowerCase() + '.'; conf = 'medium'; notes.push('a fingerspelled word after WANT is treated as the thing wanted'); }
    else if (key === 'WHERE #' || key === '# WHERE') { body = 'Where is the ' + spell.toLowerCase() + '?'; conf = 'medium'; alt.push('Where is ' + titleName(spell) + '?'); notes.push('fingerspelled word + WHERE is read as a place or thing'); }
    else if (key === 'MY NAME') { body = 'My name is...'; conf = 'low'; notes.push('name was not spelled'); }
    // ---- greetings with "how are you"
    else if (key === 'HOW YOU' || key === 'YOU HOW') body = 'How are you?';
    // ---- wh questions
    else if (key === 'WHAT') body = 'What?';
    else if (key === 'WHERE') body = 'Where?';
    else if (key === 'HOW') body = 'How?';
    else if (key === 'YOU WHERE') body = 'Where are you?';
    else if (key === 'HELP WHERE') body = 'Where is the help?';
    else if (key === 'YOU WANT WHAT') body = 'What do you want?';
    else if (key === 'YOU LOVE WHAT') body = 'What do you love?';
    else if (key === 'YOU HELP HOW' || key === 'HELP HOW') body = 'How can I help?';
    else if (key === 'WHAT HELP' || key === 'HELP WHAT') body = 'What help do you need?';
    else if (key === 'WHAT WANT' || key === 'WANT WHAT') body = 'What do you want?';
    // ---- statements and questions with YOU
    else if (key === 'YOU WANT HELP') { body = 'Do you want help?'; alt.push('You want help.'); conf = 'medium'; notes.push('question or statement: ASL shows this with the face'); }
    else if (key === 'YOU WANT') { body = 'Do you want it?'; alt.push('You want it.'); conf = 'medium'; }
    else if (key === 'YOU LOVE') { body = 'You love it.'; alt.push('Do you love it?'); conf = 'medium'; }
    else if (key === 'YOU HELP') { body = 'Can you help me?'; alt.push('You help.'); conf = 'medium'; }
    else if (key === 'HELP YOU') { body = 'Can I help you?'; alt.push('Help you.'); conf = 'medium'; }
    else if (key === 'YOU FINISH') { body = 'Are you finished?'; alt.push('You are finished.'); conf = 'medium'; }
    else if (key === 'YOU STOP') { body = 'You stop.'; alt.push('Did you stop?'); conf = 'medium'; }
    else if (key === 'LOVE YOU') body = 'I love you.';
    else if (/^YOU (GOOD|BEAUTIFUL|SORRY)$/.test(key)) { var a = ADJ[core[1].w]; body = 'You are ' + a + '.'; alt.push('Are you ' + a + '?'); conf = 'medium'; }
    else if (key === 'MY GOOD' || key === 'MY BEAUTIFUL') { body = 'My ' + ADJ[core[1].w] + '...'; conf = 'low'; }
    // ---- no subject: speaker is "I"
    else if (key === 'WANT HELP') body = 'I want help.';
    else if (key === 'WANT') { body = 'I want that.'; conf = 'medium'; }
    else if (key === 'LOVE') { body = 'Love.'; conf = 'medium'; }
    else if (key === 'FINISH') body = 'I am finished.';
    else if (key === 'SORRY') body = 'I am sorry.';
    else if (key === 'HELP') { body = please ? 'Help me.' : 'Help!'; }
    else if (key === 'STOP') body = 'Stop!';
    else if (key === 'GOOD') body = 'Good.';
    else if (key === 'BEAUTIFUL') body = 'Beautiful.';
    else if (key === 'YOU') body = 'You.';
    else if (key === 'MY') { body = 'My...'; conf = 'low'; }
    else if (key === 'NAME') body = 'Name?';
    else if (key === 'YES' || key === 'NO') body = cap(key.toLowerCase()) + '.';
    else if (key === '#') { body = titleName(spell) + '.'; conf = 'medium'; notes.push('a fingerspelled word on its own'); }
    else {
      // fallback: say the signs in order, with "you/I" only where it is certain
      body = cap(core.map(function (u) { return u.t === 'X' ? titleName(u.w) : u.w.toLowerCase(); }).join(' ')) + '.';
      conf = 'low'; notes.push('no rule for this combination, signs listed in order');
    }

    // compose: greetings first, politeness around the body, thanks as its own sentence
    var out = [];
    var lead = pre.join(', ');
    if (body) {
      var b = body;
      if (please) {
        if (/^(Help me|Stop)[.!]$/.test(b) || b === 'Help!') b = (b === 'Help!' || b === 'Help me.') ? 'Please help me.' : 'Please stop.';
        else if (/\?$/.test(b)) b = b.replace(/\?$/, ', please?');
        else b = 'Please, ' + b.charAt(0).toLowerCase() + b.slice(1);
      }
      out.push(lead ? lead + ', ' + b.charAt(0).toLowerCase() + b.slice(1) : b);
      if (lead && /^[A-Z][a-z]+, [A-Z]/.test(out[0])) out[0] = out[0];
    } else if (lead) {
      out.push(lead + (please ? ', please.' : '.'));
    } else if (please) out.push('Please.');
    if (thanks) out.push('Thank you.');
    var text = out.join(' ');
    // names keep their capital after a lowercase-d greeting
    if (spell && isName) text = text.replace(new RegExp(titleName(spell).toLowerCase(), 'g'), titleName(spell));
    return { s: text, c: conf, alt: alt, n: notes };
  }

  function translate(tokens) {
    var cl = split(units(tokens)), res = [], alts = [], notes = [], conf = 'high';
    var rank = { high: 2, medium: 1, low: 0 };
    cl.forEach(function (c) {
      var r = clause(c); if (!r) return;
      res.push(r.s); alts = alts.concat(r.alt); notes = notes.concat(r.n);
      if (rank[r.c] < rank[conf]) conf = r.c;
    });
    return { text: res.join(' '), confidence: res.length ? conf : 'low', alternatives: alts, notes: notes };
  }

  /* ---------- optional language-model polish ----------
   * The rules above are the default and need no internet. A model can make long or unusual sequences read better,
   * but it must never add meaning. Use it only when confidence is 'low', and always run acceptLLM() on the answer. */
  function llmPrompt(tokens, ruleText) {
    return {
      system: 'You turn a sequence of ASL signs into ONE short, natural English sentence. Rules: use only the meaning of the given signs; ' +
        'never add facts, names, numbers or extra requests; keep fingerspelled names exactly as spelled; ASL has no "is/are/am", add them where English needs them; ' +
        'question words come last in ASL, so move them to the front; if the signs do not make a sentence, answer with the signs joined by spaces. Output only the sentence.',
      user: 'Signs: ' + JSON.stringify(units(tokens).filter(function (u) { return u.t !== '|'; }).map(function (u) { return u.w; })) +
        '\nRule-based draft (may be rough): ' + ruleText
    };
  }
  function acceptLLM(answer, tokens) {
    var t = String(answer || '').trim();
    if (!t || t.length > 120 || /\n/.test(t)) return false;
    if (/\d/.test(t)) return false;                               // numbers were never signed
    var names = units(tokens).filter(function (u) { return u.t === 'X'; }).map(function (u) { return u.w.toLowerCase(); });
    var low = t.toLowerCase();
    for (var i = 0; i < names.length; i++) if (low.indexOf(names[i]) < 0) return false;   // spelled names must survive
    var n = units(tokens).filter(function (u) { return u.t !== '|'; }).length;
    return t.split(/\s+/).length <= 4 * n + 4;
  }

  var api = { translate: translate, llmPrompt: llmPrompt, acceptLLM: acceptLLM, WORDS: WORDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SignGrammar = api;
})(typeof window !== 'undefined' ? window : this);
